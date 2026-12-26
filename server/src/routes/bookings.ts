import { Hono } from 'hono';
import { eq, desc, sql, inArray } from 'drizzle-orm';
import { db } from '../db';
import { bookings, bookingItems, bookingItemPricingPeriods, clients, clientDeposits, depositTransactions, invoices, invoicePayments, receipts, vouchers, operationalCosts, notificationLogs } from '../db/schema';
import { requireAdmin } from '../middleware/auth';
import { generateBookingCode } from '../utils/pdf';
import { nextDocumentNumber } from '../services/DocumentNumberService';
import type { NewBooking, NewBookingItem, NewBookingItemPricingPeriod, NewClient, NewDepositTransaction, NewInvoicePayment } from '../db/schema';
import { ReceiptService } from '../services/ReceiptService';
import { notifyAdminNewBooking } from '../lib/notification';
import { getOperationalDateString, getOperationalTodayBoundaries, getArrivalWindowBoundaries, getDaysUntilArrival } from '../lib/date';
import { notificationService } from '../services/NotificationService';
import { getMuthowifArrivals, getTransportationArrivals } from '../lib/serviceArrivals';

const bookingRoutes = new Hono();
const receiptService = new ReceiptService();

// GET /api/bookings - List all bookings
bookingRoutes.get('/', requireAdmin, async (c) => {
  try {
    const unlinked = c.req.query('unlinked') === 'true';
    const clientId = c.req.query('clientId');
    const includePast = c.req.query('includePast') === 'true';
    
    // Build where conditions
    const conditions = [];
    if (unlinked) {
      conditions.push(sql`${bookings.customLaRequestId} IS NULL`);
    }
    if (clientId) {
      conditions.push(eq(bookings.clientId, parseInt(clientId)));
    }
    if (!includePast) {
      const { todayStr } = getOperationalTodayBoundaries();
      // By default hide bookings where check-in date has already passed in Asia/Riyadh
      conditions.push(sql`DATE(${bookings.checkIn}) >= ${todayStr}::date`);
    }
    
    // Query bookings table using Drizzle
    const result = await db
      .select({
        id: bookings.id,
        code: bookings.code,
        clientId: bookings.clientId,
        hotelName: bookings.hotelName,
        city: bookings.city,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
        mealPlan: bookings.mealPlan,
        hotelConfirmationNo: bookings.hotelConfirmationNo,
        source: bookings.source,
        createdAt: bookings.createdAt,
        updatedAt: bookings.updatedAt,
        meta: bookings.meta,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(bookings)
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .where(conditions.length > 0 ? sql`${conditions.reduce((acc, c, i) => i === 0 ? c : sql`${acc} AND ${c}`, sql``)}` : undefined)
      .orderBy(desc(bookings.createdAt));

    const bookingIds = result.map((booking) => booking.id).filter((id): id is number => id !== null && id !== undefined);

    let itemsByBookingId: Record<number, Array<{ id: number; bookingId: number; roomType: string; roomCount: number; unitPrice: string; hotelCostPrice: string; hasPricingPeriods: boolean }>> = {};

    if (bookingIds.length > 0) {
      const items = await db
        .select({
          id: bookingItems.id,
          bookingId: bookingItems.bookingId,
          roomType: bookingItems.roomType,
          roomCount: bookingItems.roomCount,
          unitPrice: bookingItems.unitPrice,
          hotelCostPrice: bookingItems.hotelCostPrice,
          hasPricingPeriods: bookingItems.hasPricingPeriods,
        })
        .from(bookingItems)
        .where(inArray(bookingItems.bookingId, bookingIds));

      itemsByBookingId = items.reduce((acc, item) => {
        const bucket = acc[item.bookingId] ?? [];
        bucket.push(item);
        acc[item.bookingId] = bucket;
        return acc;
      }, {} as Record<number, Array<{ id: number; bookingId: number; roomType: string; roomCount: number; unitPrice: string; hotelCostPrice: string; hasPricingPeriods: boolean }>>);
    }

    // Transform the data to match the expected API format
    const transformedBookings = result.map((booking) => {
      const meta = (booking.meta as Record<string, any>) || {};
      const guestName = (typeof meta.guestName === 'string' && meta.guestName.trim()) ? meta.guestName.trim() : (booking.clientName ?? '');
      const guestEmail = (typeof meta.guestEmail === 'string' && meta.guestEmail.trim()) ? meta.guestEmail.trim() : (booking.clientEmail ?? '');
      const guestPhone = (typeof meta.guestPhone === 'string' && meta.guestPhone.trim()) ? meta.guestPhone.trim() : (booking.clientPhone ?? '');

      return {
        id: booking.id,
        code: booking.code,
        clientId: booking.clientId,
        clientName: booking.clientName ?? '',
        clientEmail: booking.clientEmail ?? '',
        clientPhone: booking.clientPhone ?? '',
        guestName,
        guestEmail,
        guestPhone,
        hotelName: booking.hotelName,
        city: booking.city,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        totalAmount: booking.totalAmount,
        paymentStatus: booking.paymentStatus,
        bookingStatus: booking.bookingStatus,
        mealPlan: booking.mealPlan,
        hotelConfirmationNo: booking.hotelConfirmationNo,
        source: booking.source,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
        meta: booking.meta,
        items: booking.id !== undefined && booking.id !== null ? itemsByBookingId[booking.id] ?? [] : [],
      };
    });

    return c.json({
      success: true,
      data: transformedBookings,
    });
  } catch (error) {
    console.error('Error fetching bookings:', error);
    return c.json({ error: 'Failed to fetch bookings' }, 500);
  }
});

// GET /api/bookings/arrivals - Upcoming arrivals for operations staff (Next 14 days default)
bookingRoutes.get('/arrivals', requireAdmin, async (c) => {
  try {
    const { startStr: defaultStart, endStr: defaultEnd } = getArrivalWindowBoundaries(14);
    const from = c.req.query('from') || defaultStart;
    const to = c.req.query('to') || defaultEnd;
    const city = c.req.query('city');
    const hotel = c.req.query('hotel');
    const paymentStatus = c.req.query('paymentStatus');
    const voucherStatus = c.req.query('voucherStatus');
    const search = c.req.query('search');
    const serviceType = c.req.query('serviceType');

    const conditions = [
      sql`DATE(${bookings.checkIn}) >= ${from}::date`,
      sql`DATE(${bookings.checkIn}) <= ${to}::date`,
      sql`${bookings.bookingStatus} != 'cancelled'`,
    ];

    if (city && city !== 'all') {
      conditions.push(eq(bookings.city, city as any));
    }
    if (paymentStatus && paymentStatus !== 'all') {
      conditions.push(eq(bookings.paymentStatus, paymentStatus as any));
    }

    const whereClause = sql`${conditions.reduce((acc, cond, i) => i === 0 ? cond : sql`${acc} AND ${cond}`, sql``)}`;

    const rows = await db
      .select({
        id: bookings.id,
        code: bookings.code,
        clientId: bookings.clientId,
        hotelName: bookings.hotelName,
        city: bookings.city,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
        hotelConfirmationNo: bookings.hotelConfirmationNo,
        source: bookings.source,
        meta: bookings.meta,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(bookings)
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .where(whereClause)
      .orderBy(bookings.checkIn, bookings.city, bookings.hotelName, bookings.id);

    const bookingIds = rows.map((r) => r.id);

    // Eager-load items, vouchers, notification logs to avoid N+1 queries
    let itemsByBookingId: Record<number, any[]> = {};
    let vouchersByBookingId: Record<number, any> = {};
    let latestLogsByBookingId: Record<number, Record<string, any>> = {};

    if (bookingIds.length > 0) {
      const [items, vList, logs] = await Promise.all([
        db.select().from(bookingItems).where(inArray(bookingItems.bookingId, bookingIds)),
        db.select().from(vouchers).where(inArray(vouchers.bookingId, bookingIds)),
        db.select().from(notificationLogs).where(inArray(notificationLogs.bookingId, bookingIds)).orderBy(desc(notificationLogs.createdAt)),
      ]);

      items.forEach((it) => {
        const bucket = itemsByBookingId[it.bookingId] ?? [];
        bucket.push(it);
        itemsByBookingId[it.bookingId] = bucket;
      });

      vList.forEach((v) => {
        vouchersByBookingId[v.bookingId] = v;
      });

      logs.forEach((log) => {
        const bookingLogs = latestLogsByBookingId[log.bookingId] ?? {};
        const key = `${log.type}_${log.channel}`;
        if (!bookingLogs[key]) {
          bookingLogs[key] = log;
        }
        latestLogsByBookingId[log.bookingId] = bookingLogs;
      });
    }

    const todayStr = getOperationalDateString();

    const hotelArrivals = rows.map((b) => {
      const meta = (b.meta as Record<string, any>) || {};
      const guestName = (typeof meta.guestName === 'string' && meta.guestName.trim()) ? meta.guestName.trim() : (b.clientName ?? '');
      const guestEmail = (typeof meta.guestEmail === 'string' && meta.guestEmail.trim()) ? meta.guestEmail.trim() : (b.clientEmail ?? '');
      const guestPhone = (typeof meta.guestPhone === 'string' && meta.guestPhone.trim()) ? meta.guestPhone.trim() : (b.clientPhone ?? '');
      const notes = meta.specialRequests || meta.notes || '';

      const items = itemsByBookingId[b.id] || [];
      const totalRooms = items.reduce((sum, item) => sum + (item.roomCount || 0), 0);
      const roomSummary = items.map((item) => `${item.roomCount}x ${item.roomType}`).join(', ') || 'Standard Room';
      const pax = meta.numberOfGuests || (totalRooms > 0 ? totalRooms * 2 : 2);

      const voucher = vouchersByBookingId[b.id] || null;
      const bLogs = latestLogsByBookingId[b.id] || {};
      const hasSentVoucherLog = bLogs['voucher_email']?.status === 'sent' || bLogs['voucher_whatsapp']?.status === 'sent';

      let computedVoucherStatus: 'sent' | 'ready_not_sent' | 'not_ready' = 'not_ready';
      if (voucher) {
        if (voucher.sentAt || hasSentVoucherLog) {
          computedVoucherStatus = 'sent';
        } else {
          computedVoucherStatus = 'ready_not_sent';
        }
      }

      const daysUntilArrival = getDaysUntilArrival(b.checkIn, todayStr);
      const isHcnMissing = !b.hotelConfirmationNo || b.hotelConfirmationNo.trim() === '';
      const isHcnUrgent = daysUntilArrival >= 0 && daysUntilArrival <= 3 && isHcnMissing;
      const isUrgent = daysUntilArrival >= 0 && daysUntilArrival <= 3 && (b.paymentStatus !== 'paid' || computedVoucherStatus !== 'sent' || isHcnMissing);

      return {
        serviceType: 'hotel' as const,
        uid: `hotel-${b.id}`,
        id: b.id,
        code: b.code,
        clientId: b.clientId,
        clientName: b.clientName || 'Direct Customer',
        clientEmail: b.clientEmail || '',
        clientPhone: b.clientPhone || '',
        guestName,
        guestEmail,
        guestPhone,
        hotelName: b.hotelName,
        city: b.city,
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        totalAmount: b.totalAmount,
        paymentStatus: b.paymentStatus,
        hotelConfirmationNo: b.hotelConfirmationNo || null,
        source: b.source || null,
        notes,
        totalRooms,
        roomSummary,
        pax,
        daysUntilArrival,
        urgency: isUrgent ? 'critical' : (daysUntilArrival <= 3 ? 'warning' : 'normal'),
        isHcnMissing,
        isHcnUrgent,
        voucherStatus: computedVoucherStatus,
        voucherNumber: voucher?.number || null,
        voucherPdfUrl: voucher?.pdfUrl || null,
        voucherSentAt: voucher?.sentAt || null,
        eventTime: null,
        location: null,
        serviceDetail: null,
        assigneeName: null,
        assigneePhone: null,
        isAssigneeMissing: false,
        notificationSummary: {
          paymentEmail: bLogs['payment_confirmation_email']?.status || 'none',
          paymentWhatsApp: bLogs['payment_confirmation_whatsapp']?.status || 'none',
          voucherEmail: bLogs['voucher_email']?.status || 'none',
          voucherWhatsApp: bLogs['voucher_whatsapp']?.status || 'none',
        },
      };
    });

    // Merge muthowif & transportation schedules into the same operational board
    const [muthowifArrivals, transportationArrivals] = await Promise.all([
      getMuthowifArrivals(from, to, todayStr),
      getTransportationArrivals(from, to, todayStr),
    ]);

    type UnifiedArrival = (typeof hotelArrivals)[number] | (typeof muthowifArrivals)[number] | (typeof transportationArrivals)[number];
    let arrivals: UnifiedArrival[] = [...hotelArrivals, ...muthowifArrivals, ...transportationArrivals];

    // Non-hotel services have no city column; match the city against their location text instead
    if (city && city !== 'all') {
      const q = city.toLowerCase();
      arrivals = arrivals.filter((a) => a.serviceType === 'hotel' || (a.location || '').toLowerCase().includes(q));
    }

    if (paymentStatus && paymentStatus !== 'all') {
      arrivals = arrivals.filter((a) => a.paymentStatus === paymentStatus);
    }

    // In-memory filters
    if (hotel && hotel.trim()) {
      const q = hotel.toLowerCase();
      arrivals = arrivals.filter((a) => a.hotelName.toLowerCase().includes(q));
    }

    if (voucherStatus && voucherStatus !== 'all') {
      // Muthowif/transport vouchers are only issued (no delivery tracking), treat them as sent
      arrivals = arrivals.filter((a) =>
        voucherStatus === 'sent' ? (a.voucherStatus === 'sent' || a.voucherStatus === 'issued') : a.voucherStatus === voucherStatus
      );
    }

    if (search && search.trim()) {
      const q = search.toLowerCase();
      arrivals = arrivals.filter((a) =>
        a.code.toLowerCase().includes(q) ||
        a.guestName.toLowerCase().includes(q) ||
        a.clientName.toLowerCase().includes(q) ||
        (a.hotelConfirmationNo && a.hotelConfirmationNo.toLowerCase().includes(q)) ||
        (a.source && a.source.toLowerCase().includes(q)) ||
        (a.guestPhone && a.guestPhone.includes(q)) ||
        a.hotelName.toLowerCase().includes(q) ||
        (a.location && a.location.toLowerCase().includes(q)) ||
        (a.assigneeName && a.assigneeName.toLowerCase().includes(q))
      );
    }

    // Counts per service are computed before the service filter so the tabs stay informative
    const countsByServiceType = {
      hotel: arrivals.filter((a) => a.serviceType === 'hotel').length,
      muthowif: arrivals.filter((a) => a.serviceType === 'muthowif').length,
      transportation: arrivals.filter((a) => a.serviceType === 'transportation').length,
    };

    if (serviceType && serviceType !== 'all') {
      arrivals = arrivals.filter((a) => a.serviceType === serviceType);
    }

    arrivals.sort((a, b) => new Date(a.checkIn).getTime() - new Date(b.checkIn).getTime());

    // Operational summary calculations
    const summary = {
      totalArrivals: arrivals.length,
      todayArrivals: arrivals.filter((a) => a.daysUntilArrival === 0).length,
      next3DaysArrivals: arrivals.filter((a) => a.daysUntilArrival >= 0 && a.daysUntilArrival <= 3).length,
      missingHcnCount: arrivals.filter((a) => a.isHcnMissing).length,
      urgentMissingHcnCount: arrivals.filter((a) => a.isHcnUrgent).length,
      voucherNotSentCount: arrivals.filter((a) => a.voucherStatus !== 'sent' && a.voucherStatus !== 'issued').length,
      paymentIncompleteCount: arrivals.filter((a) => a.paymentStatus !== 'paid').length,
      missingAssigneeCount: arrivals.filter((a) => a.isAssigneeMissing).length,
      urgentMissingAssigneeCount: arrivals.filter((a) => a.isAssigneeMissing && a.daysUntilArrival >= 0 && a.daysUntilArrival <= 3).length,
      countsByServiceType,
      windowPeriod: {
        from,
        to,
        printedAt: new Date().toISOString(),
      },
    };

    return c.json({
      success: true,
      data: arrivals,
      summary,
    });
  } catch (error) {
    console.error('Error fetching upcoming arrivals:', error);
    return c.json({ error: 'Failed to fetch upcoming arrivals' }, 500);
  }
});

// GET /api/bookings/:id/notifications - Get all notification delivery logs for a booking
bookingRoutes.get('/:id/notifications', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam, 10);
    if (isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    const logs = await notificationService.getBookingNotifications(bookingId);
    return c.json({
      success: true,
      data: logs,
    });
  } catch (error) {
    console.error('Error fetching notification logs:', error);
    return c.json({ error: 'Failed to fetch notification logs' }, 500);
  }
});

// POST /api/bookings/:id/notifications/send - Send or resend transactional notifications
bookingRoutes.post('/:id/notifications/send', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam, 10);
    if (isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    const body = await c.req.json();
    const { type, channels, forceResend } = body;

    if (!type || !['payment_confirmation', 'voucher'].includes(type)) {
      return c.json({ error: "Invalid notification type. Must be 'payment_confirmation' or 'voucher'" }, 400);
    }

    if (type === 'payment_confirmation') {
      const result = await notificationService.sendPaymentConfirmation({
        bookingId,
        channels: channels && channels.length > 0 ? channels : ['email', 'whatsapp'],
        forceResend: Boolean(forceResend),
      });
      return c.json({
        success: true,
        data: result,
        message: 'Payment confirmation dispatch completed',
      });
    } else {
      const result = await notificationService.sendVoucher({
        bookingId,
        channels: channels && channels.length > 0 ? channels : ['email', 'whatsapp'],
        forceResend: Boolean(forceResend),
      });
      return c.json({
        success: true,
        data: result,
        message: 'Voucher notification dispatch completed',
      });
    }
  } catch (error: any) {
    console.error('Error sending notification:', error);
    return c.json({ error: error?.message || 'Failed to send notification' }, 500);
  }
});

// GET /api/bookings/:id - Get booking by ID
bookingRoutes.get('/:id', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam);

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Query bookings table with client information using Drizzle
    const result = await db
      .select({
        id: bookings.id,
        code: bookings.code,
        clientId: bookings.clientId,
        hotelName: bookings.hotelName,
        city: bookings.city,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
        mealPlan: bookings.mealPlan,
        hotelConfirmationNo: bookings.hotelConfirmationNo,
        source: bookings.source,
        meta: bookings.meta,
        createdAt: bookings.createdAt,
        updatedAt: bookings.updatedAt,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(bookings)
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (result.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    const bookingData = result[0];

    if (!bookingData) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    // Get booking items
    const items = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Get pricing periods for items that have them
    const itemsWithPricingPeriods = await Promise.all(
      items.map(async (item) => {
        if (item.hasPricingPeriods) {
          const pricingPeriods = await db
            .select()
            .from(bookingItemPricingPeriods)
            .where(eq(bookingItemPricingPeriods.bookingItemId, item.id));

          return {
            ...item,
            pricingPeriods
          };
        }
        return item;
      })
    );

    // Transform the data to match expected API format
    const meta = (bookingData.meta as Record<string, any>) || {};
    const guestName = (typeof meta.guestName === 'string' && meta.guestName.trim()) ? meta.guestName.trim() : (bookingData.clientName ?? '');
    const guestEmail = (typeof meta.guestEmail === 'string' && meta.guestEmail.trim()) ? meta.guestEmail.trim() : (bookingData.clientEmail ?? '');
    const guestPhone = (typeof meta.guestPhone === 'string' && meta.guestPhone.trim()) ? meta.guestPhone.trim() : (bookingData.clientPhone ?? '');

    const transformedBooking = {
      id: bookingData.id,
      code: bookingData.code,
      clientId: bookingData.clientId,
      clientName: bookingData.clientName,
      clientEmail: bookingData.clientEmail,
      clientPhone: bookingData.clientPhone,
      guestName,
      guestEmail,
      guestPhone,
      hotelName: bookingData.hotelName,
      city: bookingData.city,
      checkIn: bookingData.checkIn,
      checkOut: bookingData.checkOut,
      totalAmount: bookingData.totalAmount,
      paymentStatus: bookingData.paymentStatus,
      bookingStatus: bookingData.bookingStatus,
      mealPlan: bookingData.mealPlan,
      hotelConfirmationNo: bookingData.hotelConfirmationNo,
      source: bookingData.source,
      meta: bookingData.meta,
      createdAt: bookingData.createdAt,
      updatedAt: bookingData.updatedAt,
      items: itemsWithPricingPeriods
    };

    return c.json({
      success: true,
      data: transformedBooking,
    });
  } catch (error) {
    console.error('Error fetching booking:', error);
    return c.json({ error: 'Failed to fetch booking' }, 500);
  }
});

// POST /api/bookings - Create new booking with items and payment integration (bank transfer, deposit, cash)
bookingRoutes.post('/', requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const { client, booking, items, payment } = body;

    // Validate required fields
    if (!client?.name || !client?.email || !booking?.hotelName || !booking?.city || !booking?.checkIn || !booking?.checkOut || !items?.length) {
      return c.json({ error: 'Missing required fields: client (name, email), booking (hotelName, city, checkIn, checkOut), and items are required' }, 400);
    }

    // Validate payment payload (optional but must be correct if provided)
    const allowedMethods = ['bank_transfer', 'deposit', 'cash'];
    const paymentMethod = payment?.method as 'bank_transfer' | 'deposit' | 'cash' | undefined;
    const paymentAmount = payment?.amount !== undefined ? parseFloat(payment.amount) : undefined;
    if (paymentMethod && !allowedMethods.includes(paymentMethod)) {
      return c.json({ error: 'Invalid payment method. Allowed: bank_transfer, deposit, cash' }, 400);
    }
    if (paymentMethod && (paymentAmount === undefined || isNaN(paymentAmount) || paymentAmount <= 0)) {
      return c.json({ error: 'Payment amount must be a positive number' }, 400);
    }

    // Start transaction
    const result = await db.transaction(async (tx) => {
      // Create or find client
      let clientRecord;
      const requestedClientId = body.clientId ? parseInt(body.clientId) : undefined;
      const guestData = body.guest || {
        name: client.name,
        email: client.email || '',
        phone: client.phone || ''
      };

      if (requestedClientId) {
        const clientById = await tx
          .select()
          .from(clients)
          .where(eq(clients.id, requestedClientId))
          .limit(1);

        if (clientById.length > 0) {
          clientRecord = clientById[0]!;
        }
      }

      if (!clientRecord) {
        const existingClient = await tx
          .select()
          .from(clients)
          .where(eq(clients.email, client.email))
          .limit(1);

        if (existingClient.length > 0) {
          clientRecord = existingClient[0]!;
          // Only update client contact info if clientId was NOT explicitly provided (legacy behavior)
          if (!body.clientId && (client.phone !== clientRecord.phone)) {
            await tx
              .update(clients)
              .set({
                phone: client.phone,
              })
              .where(eq(clients.id, clientRecord.id));

            clientRecord = { ...clientRecord, phone: client.phone };
          }
        } else {
          const newClient: NewClient = {
            name: client.name,
            email: client.email,
            phone: client.phone || null,
          };

          const [insertedClient] = await tx
            .insert(clients)
            .values(newClient)
            .returning();

          clientRecord = insertedClient!;
        }
      }

      // Calculate nights
      const checkInDate = new Date(booking.checkIn);
      const checkOutDate = new Date(booking.checkOut);
      const nights = Math.ceil((checkOutDate.getTime() - checkInDate.getTime()) / (1000 * 60 * 60 * 24));

      // Calculate total amount from items
      const totalAmount = items.reduce((sum: number, item: any) => {
        if (item.hasPricingPeriods && item.pricingPeriods && Array.isArray(item.pricingPeriods)) {
          // Sum subtotals from pricing periods, multiplied by room count
          const itemTotal = item.pricingPeriods.reduce((periodSum: number, period: any) => {
            return periodSum + (parseFloat(period.subtotal) * item.roomCount);
          }, 0);
          return sum + itemTotal;
        } else {
          // Use traditional calculation with nights
          return sum + (parseFloat(item.unitPrice) * item.roomCount * nights);
        }
      }, 0);

      let paymentStatus: 'unpaid' | 'partial' | 'paid' = booking.paymentStatus || 'unpaid';
      let bookingMeta: Record<string, any> = {
        ...(booking.meta || {}),
        guestName: guestData.name || booking.meta?.guestName || client.name,
        guestEmail: guestData.email || booking.meta?.guestEmail || client.email || '',
        guestPhone: guestData.phone || booking.meta?.guestPhone || client.phone || '',
      };

      // Precompute payment effects (do not mutate deposits until booking is created)
      let depositUsed = 0;
      let surplusCredit = 0;
      const paymentRecords: Array<{
        method: string;
        amount: number;
        date: string;
        status: string;
        reference?: string;
      }> = [];

      if (paymentMethod === 'deposit') {
        // Ensure deposit record exists
        let depositRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, clientRecord!.id))
          .limit(1);

        if (depositRows.length === 0) {
          // Create initial deposit record
          await tx
            .insert(clientDeposits)
            .values({
              clientId: clientRecord!.id,
              currentBalance: '0',
              totalDeposited: '0',
              totalUsed: '0',
              currency: 'SAR',
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          depositRows = await tx
            .select()
            .from(clientDeposits)
            .where(eq(clientDeposits.clientId, clientRecord!.id))
            .limit(1);
        }

        const currentBalance = parseFloat(depositRows[0]!.currentBalance);

        if (currentBalance < (paymentAmount as number)) {
          return c.json({ error: `Insufficient deposit balance. Available: ${currentBalance} SAR, Requested: ${paymentAmount} SAR` }, 400);
        }

        depositUsed = Math.min(paymentAmount as number, totalAmount);
        paymentStatus = depositUsed >= totalAmount ? 'paid' : depositUsed > 0 ? 'partial' : 'unpaid';

        paymentRecords.push({
          method: 'deposit',
          amount: depositUsed,
          date: new Date().toISOString(),
          status: 'completed',
          reference: `DEP-USAGE-${Date.now()}`
        });

        bookingMeta = {
          ...bookingMeta,
          payments: [...(Array.isArray(bookingMeta.payments) ? bookingMeta.payments : []), ...paymentRecords],
          depositUsed,
          remainingBalance: Math.max(totalAmount - depositUsed, 0),
        };
      } else if (paymentMethod === 'bank_transfer' || paymentMethod === 'cash') {
        const amt = paymentAmount as number;
        if (amt >= totalAmount) {
          paymentStatus = 'paid';
          surplusCredit = amt - totalAmount;
        } else if (amt > 0) {
          paymentStatus = 'partial';
        } else {
          paymentStatus = 'unpaid';
        }

        paymentRecords.push({
          method: paymentMethod,
          amount: amt,
          date: new Date().toISOString(),
          status: 'completed',
          reference: `PAY-${Date.now()}`
        });

        bookingMeta = {
          ...bookingMeta,
          payments: [...(Array.isArray(bookingMeta.payments) ? bookingMeta.payments : []), ...paymentRecords],
          remainingBalance: Math.max(totalAmount - amt, 0),
        };
      } else {
        // No payment provided
        bookingMeta = {
          ...bookingMeta,
          payments: [...(Array.isArray(bookingMeta.payments) ? bookingMeta.payments : [])],
          remainingBalance: totalAmount,
        };
      }

      // Create booking
      const newBooking: NewBooking = {
        code: await nextDocumentNumber('BK'),
        clientId: clientRecord!.id,
        hotelName: booking.hotelName,
        city: booking.city,
        mealPlan: booking.mealPlan || 'Room Only',
        checkIn: new Date(booking.checkIn),
        checkOut: new Date(booking.checkOut),
        totalAmount: totalAmount.toString(),
        paymentStatus,
        bookingStatus: booking.bookingStatus || 'pending',
        hotelConfirmationNo: booking.hotelConfirmationNo || null,
        source: booking.source || body.source || null,
        meta: bookingMeta,
      };

      const [insertedBooking] = await tx
        .insert(bookings)
        .values(newBooking)
        .returning();

      // Create booking items
      const bookingItemsData: NewBookingItem[] = items.map((item: any) => ({
        bookingId: insertedBooking!.id,
        roomType: item.roomType,
        roomCount: item.roomCount,
        unitPrice: item.unitPrice.toString(),
        hotelCostPrice: item.hotelCostPrice ? item.hotelCostPrice.toString() : '0',
        hasPricingPeriods: item.hasPricingPeriods || false,
      }));

      const insertedItems = await tx
        .insert(bookingItems)
        .values(bookingItemsData)
        .returning();

      // Create pricing periods if applicable
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const insertedItem = insertedItems[i];

        if (item.hasPricingPeriods && item.pricingPeriods && Array.isArray(item.pricingPeriods)) {
          const pricingPeriodsData: NewBookingItemPricingPeriod[] = item.pricingPeriods.map((period: any) => ({
            bookingItemId: insertedItem!.id,
            startDate: new Date(period.startDate),
            endDate: new Date(period.endDate),
            nights: period.nights,
            unitPrice: period.unitPrice.toString(),
            hotelCostPrice: period.hotelCostPrice ? period.hotelCostPrice.toString() : '0',
            subtotal: period.subtotal.toString(),
          }));

          await tx
            .insert(bookingItemPricingPeriods)
            .values(pricingPeriodsData);
        }
      }

      // Apply deposit effects after booking creation
      if (paymentMethod === 'deposit' && depositUsed > 0) {
        // Get current deposit
        const depositRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, clientRecord!.id))
          .limit(1);
        const currentBalance = parseFloat(depositRows[0]!.currentBalance);
        const totalUsed = parseFloat(depositRows[0]!.totalUsed) + depositUsed;
        const newBalance = currentBalance - depositUsed;

        await tx
          .update(clientDeposits)
          .set({
            currentBalance: newBalance.toString(),
            totalUsed: totalUsed.toString(),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(clientDeposits.clientId, clientRecord!.id));

        const usageTx: NewDepositTransaction = {
          clientId: clientRecord!.id,
          type: 'usage',
          amount: depositUsed.toString(),
          balanceBefore: (currentBalance).toString(),
          balanceAfter: (newBalance).toString(),
          currency: 'SAR',
          status: 'completed',
          description: `Payment for booking ${insertedBooking!.code}`,
          bookingId: insertedBooking!.id,
          referenceNumber: `DEP-USAGE-${Date.now()}`,
          processedAt: new Date(),
        };
        await tx.insert(depositTransactions).values(usageTx);
      }

      // Credit surplus to deposit for bank transfer/cash
      if ((paymentMethod === 'bank_transfer' || paymentMethod === 'cash') && surplusCredit > 0) {
        // Ensure deposit record exists
        let depositRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, clientRecord!.id))
          .limit(1);
        if (depositRows.length === 0) {
          await tx
            .insert(clientDeposits)
            .values({
              clientId: clientRecord!.id,
              currentBalance: '0',
              totalDeposited: '0',
              totalUsed: '0',
              currency: 'SAR',
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          depositRows = await tx
            .select()
            .from(clientDeposits)
            .where(eq(clientDeposits.clientId, clientRecord!.id))
            .limit(1);
        }

        const currentBalance = parseFloat(depositRows[0]!.currentBalance);
        const totalDeposited = parseFloat(depositRows[0]!.totalDeposited) + surplusCredit;
        const newBalance = currentBalance + surplusCredit;

        await tx
          .update(clientDeposits)
          .set({
            currentBalance: newBalance.toString(),
            totalDeposited: totalDeposited.toString(),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(clientDeposits.clientId, clientRecord!.id));

        const depositTx: NewDepositTransaction = {
          clientId: clientRecord!.id,
          type: 'deposit',
          amount: surplusCredit.toString(),
          balanceBefore: (currentBalance).toString(),
          balanceAfter: (newBalance).toString(),
          currency: 'SAR',
          status: 'completed',
          description: `Surplus from booking ${insertedBooking!.code} via ${paymentMethod}`,
          bookingId: insertedBooking!.id,
          referenceNumber: `DEP-CREDIT-${Date.now()}`,
          processedAt: new Date(),
        };
        await tx.insert(depositTransactions).values(depositTx);
      }

      return {
        booking: insertedBooking,
        client: clientRecord,
        items: insertedItems,
        depositUsed,
        surplusCredit,
      };
    });

    // Trigger asynchronous notification to Admin (WhatsApp & Email)
    const resData = result as any;
    if (resData && resData.booking) {
      notifyAdminNewBooking({
        type: 'hotel_booking',
        bookingCode: resData.booking.code,
        customerName: resData.client?.name || client.name,
        customerPhone: resData.client?.phone || client.phone,
        customerEmail: resData.client?.email || client.email,
        title: `Booking Hotel ${resData.booking.hotelName}`,
        details: {
          'Hotel': resData.booking.hotelName,
          'Kota': resData.booking.city,
          'Check-in': new Date(resData.booking.checkIn).toLocaleDateString('id-ID'),
          'Check-out': new Date(resData.booking.checkOut).toLocaleDateString('id-ID'),
          'Jumlah Kamar': resData.items?.length ? `${resData.items.length} Kamar` : '1 Kamar',
          'Status Pembayaran': resData.booking.paymentStatus,
        },
        totalAmount: resData.booking.totalAmount,
        currency: 'SAR',
        source: 'Admin Direct Booking',
        dashboardPath: `/bookings`,
      }).catch((err) => console.error('Notification error in bookings.ts:', err));
    }

    return c.json({
      success: true,
      data: result,
      message: 'Booking created successfully',
    }, 201);
  } catch (error) {
    console.error('Error creating booking:', error);
    return c.json({ error: 'Failed to create booking. Please try again or contact support.' }, 500);
  }
});

// PUT /api/bookings/:id - Update booking with full data
bookingRoutes.put('/:id', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam);
    const body = await c.req.json();

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Validate required fields
    const {
      guestName,
      guestEmail,
      guestPhone,
      checkInDate,
      checkOutDate,
      hotelName,
      city,
      roomType,
      mealPlan,
      numberOfGuests,
      totalAmount,
      status,
      specialRequests,
      hotelCostPerNight,
      totalHotelCost,
      rooms // New field for multiple rooms support
    } = body;

    if (!guestName || !checkInDate || !checkOutDate || totalAmount === undefined || totalAmount === null) {
      return c.json({ error: 'Missing required fields: guestName, checkInDate, checkOutDate, and totalAmount are required' }, 400);
    }

    // Support both legacy single room format and new multiple rooms format
    const roomsData = rooms || (roomType ? [{
      roomType,
      roomCount: 1,
      unitPrice: totalAmount,
      hotelCostPrice: hotelCostPerNight || 0,
      pricingPeriods: []
    }] : []);

    // Check if booking exists
    const existingBooking = await db
      .select({
        id: bookings.id,
        clientId: bookings.clientId,
        meta: bookings.meta,
      })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (existingBooking.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    // Recalculate accurate totalAmount based on nights and rooms
    const checkIn = new Date(checkInDate);
    const checkOut = new Date(checkOutDate);
    const diffDays = Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
    const nights = diffDays > 0 ? diffDays : 1;

    let calculatedTotal = 0;
    if (Array.isArray(roomsData) && roomsData.length > 0) {
      for (const room of roomsData) {
        if (room.pricingPeriods && room.pricingPeriods.length > 0) {
          const roomTotal = room.pricingPeriods.reduce((sum: number, p: any) => sum + (parseFloat(p.subtotal) || 0), 0);
          calculatedTotal += roomTotal * (room.roomCount || 1);
        } else {
          calculatedTotal += (parseFloat(room.unitPrice) || 0) * (room.roomCount || 1) * nights;
        }
      }
    }

    const finalTotalAmount = calculatedTotal > 0 ? calculatedTotal : (parseFloat(totalAmount) || 0);

    // Update booking information & preserve existing metadata (e.g. payments)
    const existingMeta = (existingBooking[0]?.meta as Record<string, any>) || {};
    const paidAmount = Array.isArray(existingMeta.payments)
      ? existingMeta.payments.reduce((sum: number, p: any) => sum + (parseFloat(p.amount) || 0), 0)
      : 0;

    const metaData: Record<string, any> = {
      ...existingMeta,
      guestName,
      guestEmail: guestEmail || '',
      guestPhone: guestPhone || '',
      remainingBalance: Math.max(0, finalTotalAmount - paidAmount),
    };
    if (specialRequests !== undefined) {
      metaData.specialRequests = specialRequests;
    }
    if (numberOfGuests !== undefined) {
      metaData.numberOfGuests = numberOfGuests;
    }

    const updatePayload: any = {
      checkIn,
      checkOut,
      totalAmount: finalTotalAmount.toFixed(2),
      bookingStatus: status || 'pending',
      mealPlan: mealPlan || 'Room Only',
      meta: metaData,
      updatedAt: new Date(),
    };

    if (hotelName) updatePayload.hotelName = hotelName;
    if (city) updatePayload.city = city;
    if (body.source !== undefined) updatePayload.source = body.source ? body.source.trim() : null;

    const [updatedBooking] = await db
      .update(bookings)
      .set(updatePayload)
      .where(eq(bookings.id, bookingId))
      .returning();

    // Update booking items
    // First, get existing items to delete their pricing periods
    const existingItems = await db
      .select({ id: bookingItems.id })
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Delete pricing periods for existing items
    if (existingItems.length > 0) {
      const itemIds = existingItems.map(item => item.id);
      await db
        .delete(bookingItemPricingPeriods)
        .where(inArray(bookingItemPricingPeriods.bookingItemId, itemIds));
    }

    // Then, delete existing items
    await db
      .delete(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Insert new items for each room
    for (const room of roomsData) {
      const hasPricingPeriods = room.pricingPeriods && room.pricingPeriods.length > 0;

      const [newItem] = await db.insert(bookingItems).values({
        bookingId: bookingId,
        roomType: room.roomType as 'DBL' | 'TPL' | 'Quad',
        roomCount: room.roomCount || 1,
        unitPrice: room.unitPrice.toString(),
        hotelCostPrice: room.hotelCostPrice ? room.hotelCostPrice.toString() : '0',
        hasPricingPeriods: hasPricingPeriods,
      }).returning();

      // Insert pricing periods if they exist
      if (hasPricingPeriods && newItem) {
        const pricingPeriodsData = room.pricingPeriods.map((period: any) => ({
          bookingItemId: newItem.id,
          startDate: new Date(period.startDate),
          endDate: new Date(period.endDate),
          nights: period.nights,
          unitPrice: period.unitPrice.toString(),
          hotelCostPrice: period.hotelCostPrice ? period.hotelCostPrice.toString() : '0',
          subtotal: period.subtotal.toString(),
        }));

        await db.insert(bookingItemPricingPeriods).values(pricingPeriodsData);
      }
    }

    // Fetch updated booking with client info
    const result = await db
      .select({
        id: bookings.id,
        code: bookings.code,
        clientId: bookings.clientId,
        hotelName: bookings.hotelName,
        city: bookings.city,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
        mealPlan: bookings.mealPlan,
        meta: bookings.meta,
        createdAt: bookings.createdAt,
        updatedAt: bookings.updatedAt,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(bookings)
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .where(eq(bookings.id, bookingId))
      .limit(1);

    const bookingData = result[0];

    if (!bookingData) {
      return c.json({ error: 'Failed to fetch updated booking' }, 500);
    }

    // Get updated booking items with their pricing periods
    const items = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Get pricing periods for each item
    const itemsWithPricingPeriods = await Promise.all(
      items.map(async (item) => {
        const pricingPeriods = await db
          .select()
          .from(bookingItemPricingPeriods)
          .where(eq(bookingItemPricingPeriods.bookingItemId, item.id));

        return {
          ...item,
          pricingPeriods
        };
      })
    );

    // Transform the data to match expected API format
    const transformedBooking = {
      id: bookingData.id,
      code: bookingData.code,
      clientId: bookingData.clientId,
      clientName: bookingData.clientName,
      clientEmail: bookingData.clientEmail,
      clientPhone: bookingData.clientPhone,
      hotelName: bookingData.hotelName,
      city: bookingData.city,
      checkIn: bookingData.checkIn,
      checkOut: bookingData.checkOut,
      totalAmount: bookingData.totalAmount,
      paymentStatus: bookingData.paymentStatus,
      bookingStatus: bookingData.bookingStatus,
      mealPlan: bookingData.mealPlan,
      meta: bookingData.meta,
      createdAt: bookingData.createdAt,
      updatedAt: bookingData.updatedAt,
      items: itemsWithPricingPeriods
    };

    return c.json({
      success: true,
      data: transformedBooking,
      message: 'Booking updated successfully',
    });
  } catch (error) {
    console.error('Error updating booking:', error);
    return c.json({ error: 'Failed to update booking. Please try again or contact support.' }, 500);
  }
});

// PATCH /api/bookings/:id - Update booking status and hotel confirmation number
bookingRoutes.patch('/:id', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam);
    const body = await c.req.json();
    const { paymentStatus, bookingStatus, hotelConfirmationNo, source } = body;

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Validate status values
    const validPaymentStatuses = ['unpaid', 'partial', 'paid', 'overdue'];
    const validBookingStatuses = ['pending', 'confirmed', 'cancelled'];

    if (paymentStatus && !validPaymentStatuses.includes(paymentStatus)) {
      return c.json({ error: 'Invalid payment status' }, 400);
    }

    if (bookingStatus && !validBookingStatuses.includes(bookingStatus)) {
      return c.json({ error: 'Invalid booking status' }, 400);
    }

    // Validate hotel confirmation number if provided
    if (hotelConfirmationNo && typeof hotelConfirmationNo !== 'string') {
      return c.json({ error: 'Hotel confirmation number must be a string' }, 400);
    }

    if (hotelConfirmationNo && hotelConfirmationNo.length > 100) {
      return c.json({ error: 'Hotel confirmation number must be 100 characters or less' }, 400);
    }

    if (source !== undefined && source !== null && typeof source !== 'string') {
      return c.json({ error: 'Source must be a string' }, 400);
    }

    if (source && source.length > 255) {
      return c.json({ error: 'Source must be 255 characters or less' }, 400);
    }

    // Check if booking exists
    const existingBooking = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (existingBooking.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    // Update booking
    const updateData: any = {
      updatedAt: new Date(),
    };

    if (paymentStatus) {
      updateData.paymentStatus = paymentStatus;
    }

    if (bookingStatus) {
      updateData.bookingStatus = bookingStatus;
    }

    if (hotelConfirmationNo !== undefined) {
      updateData.hotelConfirmationNo = hotelConfirmationNo;
    }

    if (source !== undefined) {
      updateData.source = source ? source.trim() : null;
    }

    const [updatedBooking] = await db
      .update(bookings)
      .set(updateData)
      .where(eq(bookings.id, bookingId))
      .returning();

    // Sync invoice status when paymentStatus changes
    if (paymentStatus) {
      const inv = await db
        .select({ id: invoices.id, dueDate: invoices.dueDate })
        .from(invoices)
        .where(eq(invoices.bookingId, bookingId))
        .limit(1);

      if (inv.length > 0) {
        const now = new Date();
        const isOverdue = paymentStatus !== 'paid' &&
          inv[0]!.dueDate != null && new Date(inv[0]!.dueDate as any) < now;
        const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' =
          paymentStatus === 'paid' ? 'paid'
            : isOverdue ? 'overdue'
              : 'sent';

        await db
          .update(invoices)
          .set({ status: newInvoiceStatus })
          .where(eq(invoices.id, inv[0]!.id));
      }
    }

    return c.json({
      success: true,
      data: updatedBooking,
      message: 'Booking updated successfully',
    });
  } catch (error) {
    console.error('Error updating booking:', error);
    return c.json({ error: 'Failed to update booking' }, 500);
  }
});

/**
 * POST /api/bookings/:id/pay
 * Record a payment against an existing booking, integrated with deposit system and status updates.
 * Supported methods: 'bank_transfer' | 'deposit' | 'cash'
 * Behavior:
 *  - deposit: deducts from client's deposit (usage transaction), up to remaining balance
 *  - bank_transfer/cash: pays booking; if amount exceeds remaining, credits surplus to client's deposit (deposit transaction)
 * Updates booking.meta.payments[], booking.meta.remainingBalance, and booking.paymentStatus accordingly.
 */
bookingRoutes.post('/:id/pay', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam);
    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    const body = await c.req.json();
    const method = body?.method as 'bank_transfer' | 'deposit' | 'cash' | undefined;
    const amountNum = body?.amount !== undefined ? parseFloat(body.amount) : undefined;
    const referenceNumber: string | undefined = body?.referenceNumber;
    const description: string | undefined = body?.description;

    const allowedMethods = ['bank_transfer', 'deposit', 'cash'];
    if (!method || !allowedMethods.includes(method)) {
      return c.json({ error: 'Invalid or missing payment method. Allowed: bank_transfer, deposit, cash' }, 400);
    }
    if (amountNum === undefined || isNaN(amountNum) || amountNum <= 0) {
      return c.json({ error: 'Payment amount must be a positive number' }, 400);
    }

    // Fetch booking (needs clientId, totalAmount, paymentStatus, meta, code)
    const bookingRows = await db
      .select({
        id: bookings.id,
        clientId: bookings.clientId,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
        meta: bookings.meta,
        code: bookings.code,
      })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (bookingRows.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    // Require an existing invoice for this booking before accepting payments
    const invoiceRows = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(eq(invoices.bookingId, bookingId))
      .limit(1);

    if (invoiceRows.length === 0) {
      return c.json({ error: 'Invoice not found for this booking. Generate the invoice before recording payments.' }, 400);
    }

    const bookingRow = bookingRows[0]!;
    const clientId = bookingRow.clientId!;
    const totalAmountNum = parseFloat(bookingRow.totalAmount as any);
    const meta: any = bookingRow.meta || {};
    const payments: Array<{ method: string; amount: number; date: string; status: string; reference?: string }> =
      Array.isArray(meta.payments) ? meta.payments : [];

    const paidSoFar = payments.reduce((sum, p) => {
      const amt = typeof p.amount === 'string' ? parseFloat(p.amount as any) : (p.amount || 0);
      return sum + (isNaN(amt) ? 0 : amt);
    }, 0);

    let remainingBalance =
      typeof meta.remainingBalance === 'number'
        ? meta.remainingBalance
        : typeof meta.remainingBalance === 'string'
          ? parseFloat(meta.remainingBalance)
          : Math.max(totalAmountNum - paidSoFar, 0);

    if (remainingBalance <= 0) {
      return c.json({ error: 'Booking is already fully paid. No remaining balance.' }, 400);
    }

    const nowIso = new Date().toISOString();

    const updated = await db.transaction(async (tx) => {
      let newRemaining = remainingBalance;
      let newPaymentStatus: 'unpaid' | 'partial' | 'paid' | 'overdue' = bookingRow.paymentStatus || 'unpaid';
      let paidThisTxn = 0;

      if (method === 'deposit') {
        // Ensure deposit record exists
        let depositRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, clientId))
          .limit(1);

        if (depositRows.length === 0) {
          // Create initial deposit record
          await tx.insert(clientDeposits).values({
            clientId,
            currentBalance: '0',
            totalDeposited: '0',
            totalUsed: '0',
            currency: 'SAR',
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          depositRows = await tx
            .select()
            .from(clientDeposits)
            .where(eq(clientDeposits.clientId, clientId))
            .limit(1);
        }

        const currentBalance = parseFloat(depositRows[0]!.currentBalance);
        const depositUsed = Math.min(amountNum as number, remainingBalance);
        paidThisTxn = depositUsed;

        if (currentBalance < depositUsed) {
          throw new Error(`INSUFFICIENT_DEPOSIT:${currentBalance}:${depositUsed}`);
        }

        const newClientBalance = currentBalance - depositUsed;
        const newTotalUsed = parseFloat(depositRows[0]!.totalUsed) + depositUsed;

        // Update client deposit aggregates
        await tx
          .update(clientDeposits)
          .set({
            currentBalance: newClientBalance.toString(),
            totalUsed: newTotalUsed.toString(),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(clientDeposits.clientId, clientId));

        // Record usage transaction
        const usageTx: NewDepositTransaction = {
          clientId,
          type: 'usage',
          amount: depositUsed.toString(),
          balanceBefore: currentBalance.toString(),
          balanceAfter: newClientBalance.toString(),
          currency: 'SAR',
          status: 'completed',
          description: description || `Payment for booking ${bookingRow.code}`,
          bookingId: bookingId,
          referenceNumber: referenceNumber || `DEP-USAGE-${Date.now()}`,
          processedAt: new Date(),
        };
        await tx.insert(depositTransactions).values(usageTx);

        // Update booking meta
        newRemaining = Math.max(remainingBalance - depositUsed, 0);
        const terminNumber = payments.length + 1;
        const isPaidFull = newRemaining <= 0;
        let terminLabel = `Termin #${terminNumber}`;
        if (isPaidFull && terminNumber === 1) {
          terminLabel = 'Pelunasan (Lunas Penuh)';
        } else if (isPaidFull) {
          terminLabel = `Termin #${terminNumber} (Pelunasan)`;
        } else if (terminNumber === 1) {
          terminLabel = 'Termin #1 (Uang Muka / DP)';
        }

        payments.push({
          method: 'deposit',
          amount: depositUsed,
          date: nowIso,
          status: 'completed',
          reference: usageTx.referenceNumber!,
          termin: terminNumber,
          terminLabel,
          description: description || null,
        } as any);
        meta.depositUsed = (typeof meta.depositUsed === 'number' ? meta.depositUsed : parseFloat(meta.depositUsed || '0') || 0) + depositUsed;
        meta.payments = payments;
        meta.remainingBalance = newRemaining;

        newPaymentStatus = newRemaining === 0 ? 'paid' : 'partial';

        await tx
          .update(bookings)
          .set({
            paymentStatus: newPaymentStatus,
            meta: meta,
            updatedAt: new Date(),
          })
          .where(eq(bookings.id, bookingId));
      } else if (method === 'bank_transfer' || method === 'cash') {
        const payAmt = Math.min(amountNum as number, remainingBalance);
        const surplusCredit = Math.max((amountNum as number) - remainingBalance, 0);
        paidThisTxn = payAmt;

        // Update booking meta payments for the payment part
        newRemaining = Math.max(remainingBalance - payAmt, 0);
        const terminNumber = payments.length + 1;
        const isPaidFull = newRemaining <= 0;
        let terminLabel = `Termin #${terminNumber}`;
        if (isPaidFull && terminNumber === 1) {
          terminLabel = 'Pelunasan (Lunas Penuh)';
        } else if (isPaidFull) {
          terminLabel = `Termin #${terminNumber} (Pelunasan)`;
        } else if (terminNumber === 1) {
          terminLabel = 'Termin #1 (Uang Muka / DP)';
        }

        payments.push({
          method,
          amount: payAmt,
          date: nowIso,
          status: 'completed',
          reference: referenceNumber || `PAY-${Date.now()}`,
          termin: terminNumber,
          terminLabel,
          description: description || null,
        } as any);
        meta.payments = payments;
        meta.remainingBalance = newRemaining;

        newPaymentStatus = newRemaining === 0 ? 'paid' : payAmt > 0 ? 'partial' : bookingRow.paymentStatus || 'unpaid';

        await tx
          .update(bookings)
          .set({
            paymentStatus: newPaymentStatus,
            meta: meta,
            updatedAt: new Date(),
          })
          .where(eq(bookings.id, bookingId));

        // If there is surplus, credit it to client deposit
        if (surplusCredit > 0) {
          // Ensure deposit record exists
          let depositRows = await tx
            .select()
            .from(clientDeposits)
            .where(eq(clientDeposits.clientId, clientId))
            .limit(1);

          if (depositRows.length === 0) {
            await tx.insert(clientDeposits).values({
              clientId,
              currentBalance: '0',
              totalDeposited: '0',
              totalUsed: '0',
              currency: 'SAR',
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            depositRows = await tx
              .select()
              .from(clientDeposits)
              .where(eq(clientDeposits.clientId, clientId))
              .limit(1);
          }

          const currentBalance = parseFloat(depositRows[0]!.currentBalance);
          const totalDeposited = parseFloat(depositRows[0]!.totalDeposited) + surplusCredit;
          const newClientBalance = currentBalance + surplusCredit;

          await tx
            .update(clientDeposits)
            .set({
              currentBalance: newClientBalance.toString(),
              totalDeposited: totalDeposited.toString(),
              lastTransactionAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(clientDeposits.clientId, clientId));

          const depositTx: NewDepositTransaction = {
            clientId,
            type: 'deposit',
            amount: surplusCredit.toString(),
            balanceBefore: currentBalance.toString(),
            balanceAfter: newClientBalance.toString(),
            currency: 'SAR',
            status: 'completed',
            description: description || `Surplus from booking ${bookingRow.code} via ${method}`,
            bookingId: bookingId,
            referenceNumber: referenceNumber || `DEP-CREDIT-${Date.now()}`,
            processedAt: new Date(),
          };
          await tx.insert(depositTransactions).values(depositTx);
        }
      }

      // Record payment in invoice_payments table
      const currentTerminNumber = payments.length;
      const isInvoicePaidFull = newRemaining <= 0;
      let currentTerminLabel = `Termin #${currentTerminNumber}`;
      if (isInvoicePaidFull && currentTerminNumber === 1) {
        currentTerminLabel = 'Pelunasan (Lunas Penuh)';
      } else if (isInvoicePaidFull) {
        currentTerminLabel = `Termin #${currentTerminNumber} (Pelunasan)`;
      } else if (currentTerminNumber === 1) {
        currentTerminLabel = 'Termin #1 (Uang Muka / DP)';
      }

      const paymentRecord: NewInvoicePayment = {
        invoiceId: invoiceRows[0]!.id,
        amount: paidThisTxn.toString(),
        currency: 'SAR',
        method,
        referenceNumber: referenceNumber || undefined,
        paidAt: new Date(nowIso),
        status: 'completed',
        meta: {
          description: description || null,
          bookingCode: bookingRow.code,
          termin: currentTerminNumber,
          terminLabel: currentTerminLabel,
        } as any,
      };
      await tx.insert(invoicePayments).values(paymentRecord);

      // Sync invoice.status with booking.paymentStatus if invoice exists
      const inv = await tx
        .select({ id: invoices.id, dueDate: invoices.dueDate })
        .from(invoices)
        .where(eq(invoices.bookingId, bookingId))
        .limit(1);

      if (inv.length > 0) {
        const now = new Date();
        const remainingBalanceNum = typeof meta?.remainingBalance === 'number'
          ? meta.remainingBalance
          : typeof meta?.remainingBalance === 'string'
            ? parseFloat(meta.remainingBalance)
            : 0;
        const isOverdue = (remainingBalanceNum > 0) && (inv[0]!.dueDate ? new Date(inv[0]!.dueDate as any) < now : false);
        const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' =
          newPaymentStatus === 'paid' ? 'paid' : isOverdue ? 'overdue' : 'sent';
        await tx
          .update(invoices)
          .set({ status: newInvoiceStatus })
          .where(eq(invoices.id, inv[0]!.id));
      }

      // Auto-generate receipt for this payment (for every termin, matching Visa)
      let generatedReceipt = null;
      try {
        generatedReceipt = await receiptService.generateReceiptForInvoicePayment(invoiceRows[0]!.id, {
          amount: paidThisTxn,
          method,
          referenceNumber,
          paidAt: new Date(nowIso),
          description,
          termin: currentTerminNumber,
          terminLabel: currentTerminLabel,
        });
        console.log(`Auto-generated receipt for booking ${bookingId} payment (Termin #${currentTerminNumber})`);
      } catch (receiptError) {
        console.error(`Failed to auto-generate receipt for booking ${bookingId}:`, receiptError);
      }

      // Return updated booking details (same shape as GET /api/bookings/:id)
      const result = await tx
        .select({
          id: bookings.id,
          code: bookings.code,
          clientId: bookings.clientId,
          hotelName: bookings.hotelName,
          city: bookings.city,
          checkIn: bookings.checkIn,
          checkOut: bookings.checkOut,
          totalAmount: bookings.totalAmount,
          paymentStatus: bookings.paymentStatus,
          bookingStatus: bookings.bookingStatus,
          mealPlan: bookings.mealPlan,
          meta: bookings.meta,
          createdAt: bookings.createdAt,
          updatedAt: bookings.updatedAt,
          clientName: clients.name,
          clientEmail: clients.email,
          clientPhone: clients.phone,
        })
        .from(bookings)
        .leftJoin(clients, eq(bookings.clientId, clients.id))
        .where(eq(bookings.id, bookingId))
        .limit(1);

      return { booking: result[0]!, receipt: generatedReceipt, paidThisTxn, currentTerminLabel };
    });

    // Optional client notification (non-blocking)
    const payChannels: ('email' | 'whatsapp')[] = [];
    if (body?.sendEmail) payChannels.push('email');
    if (body?.sendWhatsApp) payChannels.push('whatsapp');

    if (payChannels.length > 0) {
      notificationService.sendPaymentConfirmation({
        bookingId,
        amount: updated.paidThisTxn,
        method,
        terminLabel: updated.currentTerminLabel,
        remainingBalance: (updated.booking.meta as Record<string, any>)?.remainingBalance,
        channels: payChannels,
      }).catch((err) => console.error('[NotificationService] Error in payment confirmation for booking:', err));
    }

    return c.json({
      success: true,
      data: {
        id: updated.booking.id,
        code: updated.booking.code,
        clientId: updated.booking.clientId,
        clientName: updated.booking.clientName,
        clientEmail: updated.booking.clientEmail,
        clientPhone: updated.booking.clientPhone,
        hotelName: updated.booking.hotelName,
        city: updated.booking.city,
        checkIn: updated.booking.checkIn,
        checkOut: updated.booking.checkOut,
        totalAmount: updated.booking.totalAmount,
        paymentStatus: updated.booking.paymentStatus,
        bookingStatus: updated.booking.bookingStatus,
        mealPlan: updated.booking.mealPlan,
        meta: updated.booking.meta,
        createdAt: updated.booking.createdAt,
        updatedAt: updated.booking.updatedAt,
      },
      receipt: updated.receipt,
      message: 'Payment recorded successfully',
    });
  } catch (error) {
    console.error('Error recording payment:', error);
    if (error instanceof Error && error.message.startsWith('INSUFFICIENT_DEPOSIT:')) {
      const parts = error.message.split(':');
      const available = parts[1];
      const requested = parts[2];
      return c.json(
        { error: `Insufficient deposit balance. Available: ${available} SAR, Requested: ${requested} SAR` },
        400
      );
    }
    return c.json({ error: 'Failed to record payment' }, 500);
  }
});

// DELETE /api/bookings/:id/payments/:ref - Cancel/delete a payment record
bookingRoutes.delete('/:id/payments/:ref', requireAdmin, async (c) => {
  try {
    const bookingId = parseInt(c.req.param('id').replace(/["']/g, ''));
    const paymentRef = c.req.param('ref');

    if (!bookingId || isNaN(bookingId) || !paymentRef) {
      return c.json({ error: 'Parameter tidak valid' }, 400);
    }

    const bookingRows = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (bookingRows.length === 0) {
      return c.json({ error: 'Booking tidak ditemukan' }, 404);
    }

    const bookingRow = bookingRows[0]!;
    const meta: any = bookingRow.meta || {};
    const payments: any[] = Array.isArray(meta.payments) ? meta.payments : [];

    const paymentIndex = payments.findIndex((p: any) => p.reference === paymentRef || String(p.id) === paymentRef);
    if (paymentIndex === -1) {
      return c.json({ error: 'Catatan pembayaran tidak ditemukan' }, 404);
    }

    const targetPayment = payments[paymentIndex];
    const refundAmount = typeof targetPayment.amount === 'number' ? targetPayment.amount : parseFloat(targetPayment.amount || '0');

    await db.transaction(async (tx) => {
      // 1. If method was deposit, refund client deposit
      if (targetPayment.method === 'deposit' && bookingRow.clientId) {
        const depRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, bookingRow.clientId))
          .limit(1);

        if (depRows.length > 0) {
          const currentDepBal = parseFloat(depRows[0]!.currentBalance);
          const newDepBal = currentDepBal + refundAmount;
          const newTotalUsed = Math.max(0, parseFloat(depRows[0]!.totalUsed) - refundAmount);

          await tx
            .update(clientDeposits)
            .set({
              currentBalance: newDepBal.toString(),
              totalUsed: newTotalUsed.toString(),
              lastTransactionAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(clientDeposits.clientId, bookingRow.clientId));

          const refundTx: NewDepositTransaction = {
            clientId: bookingRow.clientId,
            type: 'adjustment',
            amount: refundAmount.toString(),
            balanceBefore: currentDepBal.toString(),
            balanceAfter: newDepBal.toString(),
            currency: 'SAR',
            status: 'completed',
            description: `Refund pembatalan pembayaran booking ${bookingRow.code} (${paymentRef})`,
            bookingId: bookingId,
            referenceNumber: `DEP-REFUND-${Date.now()}`,
            processedAt: new Date(),
          };
          await tx.insert(depositTransactions).values(refundTx);
        }
      }

      // 2. Remove from payments array and re-calculate
      payments.splice(paymentIndex, 1);

      const totalAmountNum = parseFloat(bookingRow.totalAmount as any);
      const newPaidSoFar = payments.reduce((sum, p) => sum + (typeof p.amount === 'number' ? p.amount : parseFloat(p.amount || '0')), 0);
      const newRemaining = Math.max(totalAmountNum - newPaidSoFar, 0);

      meta.payments = payments;
      meta.remainingBalance = newRemaining;
      if (targetPayment.method === 'deposit') {
        meta.depositUsed = Math.max(0, (typeof meta.depositUsed === 'number' ? meta.depositUsed : parseFloat(meta.depositUsed || '0')) - refundAmount);
      }

      const newPaymentStatus: 'unpaid' | 'partial' | 'paid' =
        newPaidSoFar >= totalAmountNum ? 'paid' : newPaidSoFar > 0 ? 'partial' : 'unpaid';

      await tx
        .update(bookings)
        .set({
          paymentStatus: newPaymentStatus,
          meta,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, bookingId));

      // 3. Sync invoice status
      const inv = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.bookingId, bookingId))
        .limit(1);

      if (inv.length > 0) {
        await tx
          .update(invoices)
          .set({ status: newPaymentStatus === 'paid' ? 'paid' : 'sent' })
          .where(eq(invoices.id, inv[0]!.id));

        // 4. Delete payment from invoicePayments
        await tx
          .delete(invoicePayments)
          .where(eq(invoicePayments.referenceNumber, targetPayment.reference || paymentRef));
      }

      // 5. Delete associated receipt if any
      await tx
        .delete(receipts)
        .where(sql`${receipts.bookingId} = ${bookingId} AND (${receipts.meta}->'payment'->>'referenceNumber' = ${targetPayment.reference || paymentRef} OR ${receipts.number} = ${paymentRef})`);
    });

    return c.json({
      success: true,
      message: 'Pembayaran berhasil dibatalkan',
    });
  } catch (error: any) {
    console.error('Error deleting booking payment:', error);
    return c.json({ error: error.message || 'Gagal membatalkan pembayaran' }, 500);
  }
});

// DELETE /api/bookings/:id - Delete booking and related records
bookingRoutes.delete('/:id', requireAdmin, async (c) => {
  try {
    const idParam = c.req.param('id').replace(/["']/g, '');
    const bookingId = parseInt(idParam);

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    const deletedBooking = await db.transaction(async (tx) => {
      const existing = await tx
        .select({
          id: bookings.id,
          code: bookings.code,
          clientId: bookings.clientId,
        })
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);

      if (existing.length === 0) {
        return null;
      }

      // Get booking items to delete their pricing periods
      const itemsToDelete = await tx
        .select({ id: bookingItems.id })
        .from(bookingItems)
        .where(eq(bookingItems.bookingId, bookingId));

      // Delete pricing periods first
      if (itemsToDelete.length > 0) {
        const itemIds = itemsToDelete.map(item => item.id);
        await tx
          .delete(bookingItemPricingPeriods)
          .where(inArray(bookingItemPricingPeriods.bookingItemId, itemIds));
      }

      await tx.delete(bookingItems).where(eq(bookingItems.bookingId, bookingId));
      await tx.delete(invoices).where(eq(invoices.bookingId, bookingId));
      await tx.delete(vouchers).where(eq(vouchers.bookingId, bookingId));
      await tx.delete(operationalCosts).where(eq(operationalCosts.bookingId, bookingId));

      const [deleted] = await tx
        .delete(bookings)
        .where(eq(bookings.id, bookingId))
        .returning({
          id: bookings.id,
          code: bookings.code,
          clientId: bookings.clientId,
        });

      return deleted ?? null;
    });

    if (!deletedBooking) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    return c.json({
      success: true,
      data: deletedBooking,
      message: 'Booking deleted successfully',
    });
  } catch (error) {
    console.error('Error deleting booking:', error);
    return c.json({ error: 'Failed to delete booking' }, 500);
  }
});

export default bookingRoutes;
