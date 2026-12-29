import { Hono } from 'hono';
import { eq, desc, sql } from 'drizzle-orm';
import { db } from '../db';
import { vouchers, bookings, clients, bookingItems, muthowifVouchers, muthowifBookings } from '../db/schema';
import { requireAdmin } from '../middleware/auth';
import { generateVoucherNumber, generateVoucherPDF, generateQRCode, uploadToMinio } from '../utils/pdf';
import { nextDocumentNumber } from '../services/DocumentNumberService';
import type { NewVoucher } from '../db/schema';
import { notificationService } from '../services/NotificationService';

const voucherRoutes = new Hono();

// GET /api/vouchers - List all vouchers
voucherRoutes.get('/', requireAdmin, async (c) => {
  try {
    const standardVouchers = await db
      .select({
        id: vouchers.id,
        number: vouchers.number,
        bookingId: vouchers.bookingId,
        guestName: vouchers.guestName,
        qrUrl: vouchers.qrUrl,
        pdfUrl: vouchers.pdfUrl,
        createdAt: vouchers.createdAt,
        bookingCode: bookings.code,
        clientName: clients.name,
        clientEmail: clients.email,
        hotelName: bookings.hotelName,
        city: bookings.city,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
      })
      .from(vouchers)
      .leftJoin(bookings, eq(vouchers.bookingId, bookings.id))
      .leftJoin(clients, eq(bookings.clientId, clients.id));

    const mBookings = await db
      .select({
        id: muthowifVouchers.id,
        number: muthowifVouchers.number,
        bookingId: muthowifVouchers.muthowifBookingId,
        guestName: sql`'Customer'`,
        qrUrl: sql`null`,
        pdfUrl: muthowifVouchers.pdfUrl,
        createdAt: muthowifVouchers.createdAt,
        bookingCode: muthowifBookings.number,
        clientName: sql`'Customer'`,
        clientEmail: sql`''`,
        hotelName: sql`${muthowifBookings.events}::text`,
        city: sql`'Makkah'`,
        checkIn: muthowifBookings.dateTime,
        checkOut: muthowifBookings.dateTime,
      })
      .from(muthowifVouchers)
      .leftJoin(muthowifBookings, eq(muthowifVouchers.muthowifBookingId, muthowifBookings.id));

    const combinedVouchers = [...standardVouchers, ...mBookings].sort((a, b) => {
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateB - dateA;
    });

    return c.json({
      success: true,
      data: combinedVouchers,
    });
  } catch (error) {
    console.error('Error fetching vouchers:', error);
    return c.json({ error: 'Failed to fetch vouchers' }, 500);
  }
});

// POST /api/vouchers/:bookingId/generate - Generate voucher for booking
voucherRoutes.post('/:bookingId/generate', requireAdmin, async (c) => {
  try {
    const bookingIdParam = c.req.param('bookingId');
    const bookingId = parseInt(bookingIdParam, 10);
    const body = await c.req.json();
    const { guestName } = body;

    console.log('Generate voucher request:', {
      bookingId,
      body,
      guestName,
      guestNameType: typeof guestName,
      guestNameLength: guestName?.length
    });

    if (!bookingIdParam || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Check if booking exists
    const booking = await db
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
        mealPlan: bookings.mealPlan,
        meta: bookings.meta,
        customLaRequestId: bookings.customLaRequestId,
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

    if (booking.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    const bookingData = booking[0]!;

    console.log('Booking data found:', {
      id: bookingData.id,
      code: bookingData.code,
      paymentStatus: bookingData.paymentStatus,
      bookingStatus: bookingData.bookingStatus,
      hotelConfirmationNo: bookingData.hotelConfirmationNo,
      hotelName: bookingData.hotelName,
      clientName: bookingData.clientName
    });

    // Determine guest name
    const resolvedGuestName = (typeof guestName === 'string' ? guestName.trim() : '')
      || (typeof bookingData.meta === 'object' && bookingData.meta !== null && typeof (bookingData.meta as Record<string, unknown>).guestName === 'string'
        ? ((bookingData.meta as Record<string, unknown>).guestName as string).trim()
        : '')
      || (bookingData.clientName ? bookingData.clientName.trim() : '');

    if (!resolvedGuestName) {
      console.log('Guest name resolution failed for voucher generation', {
        providedGuestName: guestName,
        metaGuestName: typeof bookingData.meta === 'object' && bookingData.meta !== null
          ? (bookingData.meta as Record<string, unknown>).guestName
          : undefined,
        clientName: bookingData.clientName
      });
      return c.json({ error: 'Guest name is required' }, 400);
    }

    // Validate payment status - voucher can only be generated for paid bookings
    if (bookingData.paymentStatus !== 'paid') {
      console.log('Payment status validation failed:', {
        currentStatus: bookingData.paymentStatus,
        requiredStatus: 'paid'
      });
      return c.json({ 
        error: 'Cannot generate voucher: Payment must be completed first',
        details: `Current payment status is '${bookingData.paymentStatus}'. Please update the booking payment status to 'paid' before generating a voucher.`,
        currentStatus: bookingData.paymentStatus,
        requiredStatus: 'paid'
      }, 400);
    }

    // Validate hotel confirmation number - required for voucher generation
    if (!bookingData.hotelConfirmationNo) {
      console.log('Hotel confirmation number validation failed:', {
        hotelConfirmationNo: bookingData.hotelConfirmationNo
      });
      return c.json({ 
        error: 'Cannot generate voucher: Hotel confirmation number required',
        details: 'Please add a hotel confirmation number to this booking before generating a voucher. This ensures the booking is confirmed with the hotel.',
        solution: 'Update the booking with the hotel confirmation number received from the hotel.'
      }, 400);
    }

    // Check if voucher already exists for this booking
    const existingVoucher = await db
      .select()
      .from(vouchers)
      .where(eq(vouchers.bookingId, bookingId))
      .limit(1);

    // Always delete existing voucher if it exists (auto-replace behavior)
    if (existingVoucher.length > 0 && existingVoucher[0]) {
      await db
        .delete(vouchers)
        .where(eq(vouchers.bookingId, bookingId));
      console.log('Existing voucher deleted for auto-replacement:', {
        bookingId,
        deletedVoucherId: existingVoucher[0].id
      });
    }

    // Generate voucher number
    const voucherNumber = await nextDocumentNumber('VCH');

    // Generate QR code data (voucher verification URL)
    const qrData = `${process.env.BASE_URL || 'http://localhost:3000'}/api/vouchers/verify/${voucherNumber}`;
    const qrCodeDataURL = await generateQRCode(qrData);

    // Create voucher object for PDF generation
    const voucherForPDF = {
      id: 0, // temporary ID
      number: voucherNumber,
      bookingId: bookingId,
      guestName: resolvedGuestName,
      qrUrl: qrData,
      pdfUrl: null,
      sentAt: null,
      sentBy: null,
      createdAt: new Date(),
    };

    // Create proper booking object for PDF generation
    const bookingForPDF = {
      id: bookingData.id,
      code: bookingData.code,
      clientId: bookingData.clientId!,
      hotelName: bookingData.hotelName,
      city: bookingData.city,
      checkIn: bookingData.checkIn,
      checkOut: bookingData.checkOut,
      totalAmount: bookingData.totalAmount,
      paymentStatus: bookingData.paymentStatus,
      bookingStatus: bookingData.bookingStatus,
      hotelConfirmationNo: bookingData.hotelConfirmationNo,
      source: bookingData.source || null,
      mealPlan: bookingData.mealPlan,
      meta: bookingData.meta,
      customLaRequestId: bookingData.customLaRequestId,
      createdAt: bookingData.createdAt,
      updatedAt: bookingData.updatedAt,
    };

    // Get booking items for room details
    const bookingItemsData = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Generate PDF
    const pdfBuffer = await generateVoucherPDF(
      voucherForPDF,
      bookingForPDF,
      {
        id: bookingData.clientId!,
        name: bookingData.clientName!,
        email: bookingData.clientEmail!,
        phone: bookingData.clientPhone,
        address: null,
        notes: null,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      bookingItemsData,
      qrCodeDataURL
    );

    // Upload to MinIO
    const pdfUrl = await uploadToMinio(
      `vouchers/${voucherNumber}.pdf`,
      pdfBuffer,
      'application/pdf'
    );

    // Save voucher to database
    const newVoucher: NewVoucher = {
      number: voucherNumber,
      bookingId: bookingId,
      guestName: resolvedGuestName,
      qrUrl: qrData,
      pdfUrl: pdfUrl,
    };

    const [insertedVoucher] = await db
      .insert(vouchers)
      .values(newVoucher)
      .returning();

    // Automatically email voucher PDF (attachment + download link) to guest/client
    let emailNotification: { status: string; recipient?: string; errorMessage?: string } | null = null;
    try {
      const dispatch = await notificationService.sendVoucher({
        bookingId,
        voucherId: insertedVoucher?.id,
        voucherNumber,
        channels: ['email'],
        forceResend: true,
        pdfBuffer,
      });
      const emailRes = dispatch.results.find((r) => r.channel === 'email');
      if (emailRes) {
        emailNotification = {
          status: emailRes.status,
          recipient: emailRes.recipient,
          errorMessage: emailRes.errorMessage,
        };
      }
    } catch (emailErr: any) {
      console.error('[Voucher] Auto-send voucher email failed (non-blocking):', emailErr);
      emailNotification = {
        status: 'failed',
        errorMessage: emailErr?.message || 'Gagal mengirim email voucher',
      };
    }

    return c.json({
      success: true,
      data: insertedVoucher,
      message: 'Voucher generated successfully',
      downloadUrl: `/api/vouchers/by-number/${voucherNumber}`,
      emailNotification,
    }, 201);
  } catch (error) {
    console.error('Error generating voucher:', error);
    return c.json({ error: 'Failed to generate voucher' }, 500);
  }
});

// GET /api/vouchers/by-number/:number - Serve voucher PDF (Public for client downloads)
voucherRoutes.get('/by-number/:number', async (c) => {
  try {
    const voucherNumber = c.req.param('number');

    if (!voucherNumber) {
      return c.json({ error: 'Voucher number is required' }, 400);
    }

    // Find voucher by number
    let pdfUrl = null;

    if (voucherNumber.startsWith('MBV-')) {
      const v = await db.select({ pdfUrl: muthowifVouchers.pdfUrl }).from(muthowifVouchers).where(eq(muthowifVouchers.number, voucherNumber)).limit(1);
      if (v.length > 0) pdfUrl = v[0]?.pdfUrl;
    } else {
      const v = await db.select({ pdfUrl: vouchers.pdfUrl }).from(vouchers).where(eq(vouchers.number, voucherNumber)).limit(1);
      if (v.length > 0) pdfUrl = v[0]?.pdfUrl;
    }

    if (!pdfUrl) {
      return c.json({ error: 'Voucher not found or PDF not available' }, 404);
    }
    
    // Create mock voucherData for the rest of the function
    const voucherData = { pdfUrl };

    const urlParts = voucherData.pdfUrl.split('/');
    const fileName = urlParts.slice(-2).join('/');

    const { getFileStreamFromMinio } = await import('../utils/pdf');
    const fileStream = await getFileStreamFromMinio(fileName);

    c.header('Content-Type', 'application/pdf');
    c.header('Content-Disposition', `attachment; filename="${voucherNumber}.pdf"`);

    const webStream = new ReadableStream({
      start(controller) {
        fileStream.on('data', (chunk: any) => controller.enqueue(chunk));
        fileStream.on('end', () => controller.close());
        fileStream.on('error', (err: any) => controller.error(err));
      }
    });

    return c.body(webStream as any);
  } catch (error) {
    console.error('Error serving voucher PDF:', error);
    return c.json({ error: 'Failed to serve voucher PDF' }, 500);
  }
});



// Endpoint untuk generate voucher dengan tabel yang benar
voucherRoutes.post('/hotel/:bookingId/generate', async (c) => {
  try {
    const bookingId = parseInt(c.req.param('bookingId'));
    const body = await c.req.json();

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    if (!body.guestName || typeof body.guestName !== 'string' || body.guestName.trim().length === 0) {
      return c.json({ error: 'Guest name is required' }, 400);
    }

    // Query booking dari tabel bookings
    const bookingResult = await db.execute(
      sql`SELECT id, code, client_id, hotel_name, city, check_in, check_out, total_amount, payment_status, booking_status 
          FROM bookings 
          WHERE id = ${bookingId}`
    );

    if (bookingResult.length === 0) {
      return c.json({ error: 'Booking not found' }, 404);
    }

    const booking = bookingResult[0];
    if (!booking) {
      return c.json({ error: 'Booking data not found' }, 404);
    }

    // Check if voucher already exists
    const existingVoucherResult = await db.execute(
      sql`SELECT id, number FROM vouchers WHERE booking_id = ${bookingId}`
    );

    if (existingVoucherResult.length > 0) {
      return c.json({ 
        error: 'Voucher already exists for this booking',
        existingVoucher: existingVoucherResult[0]
      }, 400);
    }

    // Generate voucher number
    const voucherNumber = await nextDocumentNumber('VCH');

    // Generate QR code
    const qrCode = await generateQRCode(voucherNumber);

    // Insert voucher ke tabel vouchers
    const newVoucherResult = await db.execute(
      sql`INSERT INTO vouchers (number, booking_id, guest_name, qr_url, pdf_url, created_at) 
          VALUES (${voucherNumber}, ${bookingId}, ${body.guestName}, ${qrCode}, '', NOW()) 
          RETURNING id, number`
    );

    if (!newVoucherResult[0]) {
      throw new Error('Failed to insert voucher');
    }

    return c.json({
      success: true,
      message: 'Voucher generated successfully',
      voucher: {
        id: newVoucherResult[0].id,
        voucherNumber: newVoucherResult[0].number,
        bookingId: bookingId,
        guestName: body.guestName,
        qrCode,
        booking: {
          code: booking.code,
          hotelName: booking.hotel_name,
          city: booking.city,
          checkIn: booking.check_in,
          checkOut: booking.check_out,
          totalAmount: booking.total_amount,
          paymentStatus: booking.payment_status,
          bookingStatus: booking.booking_status
        }
      }
    });

  } catch (error) {
    console.error('❌ Error generating voucher:', error);
    return c.json({ 
      error: 'Failed to generate voucher', 
      details: error instanceof Error ? error.message : String(error) 
    }, 500);
  }
});

// POST /api/vouchers/:bookingId/send - Explicitly send voucher to client via Email and/or WhatsApp
voucherRoutes.post('/:bookingId/send', requireAdmin, async (c) => {
  try {
    const bookingIdParam = c.req.param('bookingId');
    const bookingId = parseInt(bookingIdParam, 10);
    if (isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    const body = await c.req.json().catch(() => ({}));
    const { channels, forceResend, email, updateClientEmail } = body;
    const overrideEmail = typeof email === 'string' && email.trim() ? email.trim() : undefined;

    if (updateClientEmail && overrideEmail && overrideEmail.includes('@')) {
      try {
        const bRows = await db.select({ clientId: bookings.clientId }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
        const clientId = bRows[0]?.clientId;
        if (clientId) {
          await db.update(clients).set({ email: overrideEmail, updatedAt: new Date() }).where(eq(clients.id, clientId));
        }
      } catch (updateErr) {
        console.warn('[Voucher Send] Could not persist client email update:', updateErr);
      }
    }

    const result = await notificationService.sendVoucher({
      bookingId,
      channels: channels && channels.length > 0 ? channels : ['email', 'whatsapp'],
      forceResend: Boolean(forceResend),
      overrideEmail,
    });

    return c.json({
      success: true,
      data: result,
      message: 'Voucher dispatch completed',
    });
  } catch (error: any) {
    console.error('Error sending voucher:', error);
    return c.json({ error: error?.message || 'Failed to send voucher' }, 500);
  }
});

export default voucherRoutes;

