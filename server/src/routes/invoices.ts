import { Hono } from 'hono';
import { eq, desc, asc, sql } from 'drizzle-orm';
import { db } from '../db';
import { invoices, bookings, clients, bookingItems, bookingItemPricingPeriods, clientDeposits, depositTransactions, bookingServiceItems, invoicePayments, transportationInvoices, transportationBookings, transportationRoutes, serviceOrderInvoices, serviceOrders, customLaInvoices, customLaRequests, muthowifInvoices, muthowifBookings, manualInvoices, manualInvoicePayments, manualInvoiceReceipts, agentRequestInvoices, agentRequests, user } from '../db/schema';
import { requireAdminOrFinance } from '../middleware/auth';
import { allocateMergedInvoicePayment, reverseMergedInvoicePayment, type PaymentAllocation } from '../services/MergedInvoicePaymentSync';
import { generateInvoiceNumber, generateInvoicePDF, generateManualInvoicePDF, generateManualInvoiceReceiptPDF, uploadToMinio, checkFileExistsInMinio, deleteFromMinio } from '../utils/pdf';
import { TemplateHelpers } from '../utils/template';
import type { NewInvoice, NewDepositTransaction, NewInvoicePayment, NewManualInvoicePayment, NewManualInvoiceReceipt } from '../db/schema';
import { ReceiptService } from '../services/ReceiptService';
import { getCurrentSarToIdrRate } from '../services/ExchangeRateService';
import { notificationService } from '../services/NotificationService';

const invoiceRoutes = new Hono();
const receiptService = new ReceiptService();



// GET /api/invoices/booking/:bookingId - Get or create invoice for booking
invoiceRoutes.get('/booking/:bookingId', requireAdminOrFinance, async (c) => {
  try {
    const bookingId = parseInt(c.req.param('bookingId'));
    const dueDateParam = c.req.query('dueDate');
    const forceRegenerate = c.req.query('force') === 'true';

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Validate required dueDate
    if (!dueDateParam) {
      return c.json({ error: 'dueDate query parameter is required' }, 400);
    }

    const customDueDate = new Date(dueDateParam);

    // Check if invoice already exists for this booking
    const existingInvoice = await db
      .select()
      .from(invoices)
      .where(eq(invoices.bookingId, bookingId))
      .limit(1);

    if (existingInvoice.length > 0 && existingInvoice[0]) {
      const currentInvoice = existingInvoice[0];

      if (forceRegenerate) {
        const pdfUrl = currentInvoice.pdfUrl;
        if (pdfUrl) {
          const urlParts = pdfUrl.split('/');
          const fileName = urlParts.slice(-2).join('/');
          try {
            await deleteFromMinio(fileName);
          } catch (error) {
            console.warn(`Failed to delete invoice PDF ${fileName}:`, error);
          }
        }

        await db
          .delete(invoices)
          .where(eq(invoices.id, currentInvoice.id));
      } else {
        const pdfUrl = currentInvoice.pdfUrl;
        if (pdfUrl) {
          // Extract filename from URL (e.g., "invoices/INV-2025-885598.pdf")
          const urlParts = pdfUrl.split('/');
          const fileName = urlParts.slice(-2).join('/'); // Get "invoices/filename.pdf"

          const fileExists = await checkFileExistsInMinio(fileName);

          if (fileExists) {
            return c.json({
              success: true,
              data: currentInvoice,
              message: 'Invoice already exists.',
            });
          } else {
            // File doesn't exist, delete the database record and regenerate
            await db
              .delete(invoices)
              .where(eq(invoices.id, currentInvoice.id));

            console.log(`PDF file not found for invoice ${currentInvoice.number}, regenerating...`);
          }
        }
      }
    }

    // If not, create a new one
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
        mealPlan: bookings.mealPlan,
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

    // Get booking items with pricing periods
    const items = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    // Fetch extra service items (e.g., visa umrah, transportation)
    const extraServiceItems = await db
      .select()
      .from(bookingServiceItems)
      .where(eq(bookingServiceItems.bookingId, bookingId));

    // Calculate extra service items total
    const extraTotal = (extraServiceItems || []).reduce((sum, s) => {
      const sub = Number((s as any).subtotal ?? 0);
      return sum + (isNaN(sub) ? 0 : sub);
    }, 0);

    console.log('Raw booking items from database (POST):', items.map(item => ({
      id: item.id,
      roomType: item.roomType,
      roomCount: item.roomCount,
      unitPrice: item.unitPrice,
      hasPricingPeriods: item.hasPricingPeriods,
      unitPriceType: typeof item.unitPrice
    })));

    // Get pricing periods for items that have them
    const itemsWithPricingPeriods = await Promise.all(
      items.map(async (item) => {
        if (item.hasPricingPeriods) {
          const pricingPeriods = await db
            .select()
            .from(bookingItemPricingPeriods)
            .where(eq(bookingItemPricingPeriods.bookingItemId, item.id));

          console.log(`Pricing periods for item ${item.id} (POST):`, pricingPeriods);

          return {
            ...item,
            pricingPeriods
          };
        }
        console.log(`Item ${item.id} has no pricing periods (POST), returning as-is`);
        return item;
      })
    );

    console.log('Final items with pricing periods (POST):', itemsWithPricingPeriods.map(item => ({
      id: item.id,
      roomType: item.roomType,
      unitPrice: item.unitPrice,
      hasPricingPeriods: item.hasPricingPeriods,
      pricingPeriodsCount: (item as any).pricingPeriods ? (item as any).pricingPeriods.length : 0
    })));

    const bookingData = booking[0]!;

    // Generate invoice number
    const invoiceNumber = generateInvoiceNumber();

    // Calculate dates
    const issueDate = new Date();
    const dueDate = customDueDate; // Use the provided due date

    // Snapshot exchange rate at invoice creation time
    let exchangeRateSnapshot: { rate: number; source: string; rateType: string; sourceUpdatedAt: string | null; convertedAmountIdr: number } | null = null;
    try {
      const rateData = await getCurrentSarToIdrRate();
      const sarAmount = (Number(bookingData.totalAmount) || 0) + extraTotal;
      exchangeRateSnapshot = {
        rate: rateData.rate,
        source: rateData.source,
        rateType: rateData.rateType,
        sourceUpdatedAt: rateData.sourceUpdatedAt,
        convertedAmountIdr: Math.round(sarAmount * rateData.rate),
      };
    } catch (err) {
      console.warn('[Invoice] Could not snapshot exchange rate:', err instanceof Error ? err.message : err);
    }

    // Save invoice to database FIRST with null pdfUrl
    const newInvoice: NewInvoice = {
      number: invoiceNumber,
      bookingId: bookingId,
      amount: ((Number(bookingData.totalAmount) || 0) + extraTotal).toFixed(2),
      currency: 'SAR',
      issueDate: issueDate,
      dueDate: dueDate,
      status: 'draft',
      pdfUrl: null,
      // Exchange rate snapshot (frozen)
      exchangeRate: exchangeRateSnapshot ? String(exchangeRateSnapshot.rate) : null,
      exchangeRateSource: exchangeRateSnapshot?.source || null,
      exchangeRateType: exchangeRateSnapshot?.rateType || null,
      exchangeRateSourceUpdatedAt: exchangeRateSnapshot?.sourceUpdatedAt ? new Date(exchangeRateSnapshot.sourceUpdatedAt) : null,
      convertedAmountIdr: exchangeRateSnapshot ? String(exchangeRateSnapshot.convertedAmountIdr) : null,
    };

    const [insertedInvoice] = await db
      .insert(invoices)
      .values(newInvoice)
      .returning();

    // Now attempt to generate PDF
    try {
      // Create invoice object for PDF generation
      const invoiceForPDF = {
        id: insertedInvoice!.id,
        number: invoiceNumber,
        bookingId: bookingId,
        amount: (Number(bookingData.totalAmount) || 0) + extraTotal,
        currency: 'SAR',
        issueDate: new Date(), // Use current date as invoice date
        dueDate: customDueDate, // Use the provided due date
        status: 'draft' as const,
        pdfUrl: null,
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
        mealPlan: bookingData.mealPlan,
        meta: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Generate PDF
      const pdfBuffer = await generateInvoicePDF(
        invoiceForPDF,
        bookingForPDF,
        {
          id: bookingData.clientId!,
          name: bookingData.clientName!,
          email: bookingData.clientEmail!,
          phone: bookingData.clientPhone,
          createdAt: new Date(),
        },
        itemsWithPricingPeriods,
        customDueDate,
        new Date(), // Use current date as invoice date
        extraServiceItems
      );

      // Upload to MinIO and save to database
      const pdfUrl = await uploadToMinio(
        `invoices/${invoiceNumber}.pdf`,
        pdfBuffer,
        'application/pdf'
      );

      // Update the invoice in database with PDF URL
      await db.update(invoices).set({ pdfUrl }).where(eq(invoices.id, insertedInvoice!.id));
      insertedInvoice!.pdfUrl = pdfUrl;
    } catch (pdfError) {
      console.error('Failed to generate/upload PDF, but invoice was created in DB:', pdfError);
      // We don't fail the request, we just return the invoice with pdfUrl: null
    }

    // Optional client invoice notification
    const sendEmailQuery = c.req.query('sendEmail') === 'true';
    const sendWhatsAppQuery = c.req.query('sendWhatsApp') === 'true';
    const invoiceChannels: ('email' | 'whatsapp')[] = [];
    if (sendEmailQuery) invoiceChannels.push('email');
    if (sendWhatsAppQuery) invoiceChannels.push('whatsapp');

    if (invoiceChannels.length > 0) {
      notificationService.sendInvoice({
        bookingId: bookingData.id,
        clientId: bookingData.clientId || undefined,
        invoiceNumber,
        recipientName: bookingData.clientName || 'Pelanggan Musafirin',
        recipientEmail: bookingData.clientEmail || undefined,
        recipientPhone: bookingData.clientPhone || undefined,
        totalAmount: (Number(bookingData.totalAmount) || 0) + extraTotal,
        currency: 'SAR',
        dueDate: customDueDate,
        issueDate: new Date(),
        channels: invoiceChannels,
      }).catch((err) => console.error('[NotificationService] Error sending invoice notification:', err));
    }

    return c.json({
      success: true,
      data: insertedInvoice,
      message: 'Invoice generated successfully',
    }, 201);

  } catch (error) {
    console.error('Error in get-or-create-invoice:', error);
    return c.json({ error: 'Failed to get or create invoice' }, 500);
  }
});

/**
 * DELETE /api/invoices/:invoiceId
 * Hapus invoice beserta file PDF di MinIO.
 * Catatan:
 * - Pembayaran (invoicePayments) akan terhapus otomatis (ON DELETE CASCADE).
 * - Receipt yang terkait akan diset invoiceId = NULL (ON DELETE SET NULL).
 */
invoiceRoutes.delete('/:invoiceId', requireAdminOrFinance, async (c) => {
  try {
    const invoiceId = parseInt(c.req.param('invoiceId'));
    if (!invoiceId || isNaN(invoiceId)) {
      return c.json({ error: 'Invalid invoice ID' }, 400);
    }

    // Ambil invoice terlebih dahulu
    const existing = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (existing.length === 0) {
      const existingManual = await db
        .select()
        .from(manualInvoices)
        .where(eq(manualInvoices.id, invoiceId))
        .limit(1);

      if (existingManual.length > 0) {
        const inv = existingManual[0]!;
        if (inv.pdfUrl) {
          const urlParts = inv.pdfUrl.split('/');
          const fileName = urlParts.slice(-2).join('/');
          try {
            await deleteFromMinio(fileName);
          } catch (err) {
            console.warn(`Failed to delete manual invoice PDF ${fileName}:`, err);
          }
        }
        await db.delete(manualInvoices).where(eq(manualInvoices.id, invoiceId));
        return c.json({
          success: true,
          message: 'Invoice deleted successfully',
        });
      }
      return c.json({ error: 'Invoice not found' }, 404);
    }

    const invoice = existing[0]!;

    // Hapus file PDF dari MinIO jika ada
    if (invoice.pdfUrl) {
      const urlParts = invoice.pdfUrl.split('/');
      const fileName = urlParts.slice(-2).join('/'); // e.g. "invoices/INV-XXXX.pdf"
      try {
        await deleteFromMinio(fileName);
      } catch (err) {
        console.warn(`Failed to delete invoice PDF ${fileName}:`, err);
      }
    }

    // Hapus invoice dari database (payments akan cascade, receipts set null)
    await db.delete(invoices).where(eq(invoices.id, invoiceId));

    return c.json({
      success: true,
      message: 'Invoice deleted successfully',
    });
  } catch (error) {
    console.error('Error deleting invoice:', error);
    return c.json({ error: 'Failed to delete invoice' }, 500);
  }
});

// GET /api/invoices - List all invoices
invoiceRoutes.get('/', requireAdminOrFinance, async (c) => {
  try {
    const [
      allInvoicesResult,
      allTransportationInvoicesResult,
      allServiceOrderInvoicesResult,
      allCustomLaInvoicesResult,
      allMuthowifInvoicesResult,
      allAgentRequestInvoicesResult,
      allManualInvoicesResult,
    ] = await Promise.allSettled([
      // 1. Hotel Invoices
      db
        .select({
          id: invoices.id,
          number: invoices.number,
          bookingId: invoices.bookingId,
          amount: invoices.amount,
          currency: invoices.currency,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          status: invoices.status,
          pdfUrl: invoices.pdfUrl,
          bookingCode: bookings.code,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: bookings.hotelName,
          city: bookings.city,
        })
        .from(invoices)
        .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
        .leftJoin(clients, eq(bookings.clientId, clients.id)),

      // 2. Transportation Invoices
      db
        .select({
          id: transportationInvoices.id,
          number: transportationInvoices.number,
          bookingId: transportationInvoices.transportationBookingId,
          amount: transportationInvoices.amount,
          currency: transportationInvoices.currency,
          issueDate: transportationInvoices.issueDate,
          dueDate: transportationInvoices.dueDate,
          status: transportationInvoices.status,
          pdfUrl: transportationInvoices.pdfUrl,
          bookingCode: transportationBookings.number,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: transportationBookings.customerName,
          city: transportationBookings.status,
        })
        .from(transportationInvoices)
        .leftJoin(transportationBookings, eq(transportationInvoices.transportationBookingId, transportationBookings.id))
        .leftJoin(clients, eq(transportationBookings.clientId, clients.id)),

      // 3. Service Order Invoices
      db
        .select({
          id: serviceOrderInvoices.id,
          number: serviceOrderInvoices.number,
          bookingId: serviceOrderInvoices.serviceOrderId,
          amount: serviceOrderInvoices.amount,
          currency: serviceOrderInvoices.currency,
          issueDate: serviceOrderInvoices.issueDate,
          dueDate: serviceOrderInvoices.dueDate,
          status: serviceOrderInvoices.status,
          pdfUrl: serviceOrderInvoices.pdfUrl,
          bookingCode: serviceOrders.number,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: serviceOrders.productType,
          city: serviceOrders.status,
        })
        .from(serviceOrderInvoices)
        .leftJoin(serviceOrders, eq(serviceOrderInvoices.serviceOrderId, serviceOrders.id))
        .leftJoin(clients, eq(serviceOrders.clientId, clients.id)),

      // 4. Custom LA Invoices
      db
        .select({
          id: customLaInvoices.id,
          number: customLaInvoices.number,
          bookingId: customLaInvoices.customLaRequestId,
          amount: customLaInvoices.amount,
          currency: customLaInvoices.currency,
          issueDate: customLaInvoices.issueDate,
          dueDate: customLaInvoices.dueDate,
          status: customLaInvoices.status,
          pdfUrl: customLaInvoices.pdfUrl,
          bookingCode: customLaRequests.number,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: customLaRequests.travelName,
          city: customLaRequests.status,
        })
        .from(customLaInvoices)
        .leftJoin(customLaRequests, eq(customLaInvoices.customLaRequestId, customLaRequests.id))
        .leftJoin(clients, eq(customLaRequests.clientId, clients.id)),

      // 5. Muthowif Invoices
      db
        .select({
          id: muthowifInvoices.id,
          number: muthowifInvoices.number,
          bookingId: muthowifInvoices.muthowifBookingId,
          amount: muthowifInvoices.amount,
          currency: muthowifInvoices.currency,
          issueDate: muthowifInvoices.issueDate,
          dueDate: muthowifInvoices.dueDate,
          status: muthowifInvoices.status,
          pdfUrl: muthowifInvoices.pdfUrl,
          bookingCode: muthowifBookings.number,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: sql`${muthowifBookings.events}::text`,
          city: muthowifBookings.status,
        })
        .from(muthowifInvoices)
        .leftJoin(muthowifBookings, eq(muthowifInvoices.muthowifBookingId, muthowifBookings.id))
        .leftJoin(clients, eq(muthowifBookings.clientId, clients.id)),

      // 6. Agent Request Invoices
      db
        .select({
          id: agentRequestInvoices.id,
          number: agentRequestInvoices.number,
          bookingId: agentRequestInvoices.agentRequestId,
          amount: agentRequestInvoices.amount,
          currency: agentRequestInvoices.currency,
          issueDate: agentRequestInvoices.issueDate,
          dueDate: agentRequestInvoices.dueDate,
          status: agentRequestInvoices.status,
          pdfUrl: agentRequestInvoices.pdfUrl,
          bookingCode: agentRequests.requestNumber,
          clientName: user.name,
          clientEmail: user.email,
          hotelName: agentRequests.title,
          city: agentRequests.serviceType,
        })
        .from(agentRequestInvoices)
        .leftJoin(agentRequests, eq(agentRequestInvoices.agentRequestId, agentRequests.id))
        .leftJoin(user, eq(agentRequests.agentId, user.id)),

      // 7. Manual Invoices
      db
        .select({
          id: manualInvoices.id,
          number: manualInvoices.number,
          bookingId: manualInvoices.id,
          amount: manualInvoices.amount,
          currency: manualInvoices.currency,
          issueDate: manualInvoices.issueDate,
          dueDate: manualInvoices.dueDate,
          status: manualInvoices.status,
          pdfUrl: manualInvoices.pdfUrl,
          bookingCode: sql`'MANUAL'`.as('bookingCode'),
          clientName: manualInvoices.clientName,
          clientEmail: manualInvoices.clientEmail,
          hotelName: sql`COALESCE(${manualInvoices.title}, 'Invoice Manual')`.as('hotelName'),
          city: sql`'Manual'`.as('city'),
        })
        .from(manualInvoices),
    ]);

    const allInvoices = allInvoicesResult.status === 'fulfilled' ? allInvoicesResult.value : [];
    if (allInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch standard invoices:', allInvoicesResult.reason);
    }

    const allTransportationInvoices = allTransportationInvoicesResult.status === 'fulfilled' ? allTransportationInvoicesResult.value : [];
    if (allTransportationInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch transportation invoices:', allTransportationInvoicesResult.reason);
    }

    const allServiceOrderInvoices = allServiceOrderInvoicesResult.status === 'fulfilled' ? allServiceOrderInvoicesResult.value : [];
    if (allServiceOrderInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch service order invoices:', allServiceOrderInvoicesResult.reason);
    }

    const allCustomLaInvoices = allCustomLaInvoicesResult.status === 'fulfilled' ? allCustomLaInvoicesResult.value : [];
    if (allCustomLaInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch custom LA invoices:', allCustomLaInvoicesResult.reason);
    }

    const allMuthowifInvoices = allMuthowifInvoicesResult.status === 'fulfilled' ? allMuthowifInvoicesResult.value : [];
    if (allMuthowifInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch muthowif invoices:', allMuthowifInvoicesResult.reason);
    }

    const allAgentRequestInvoices = allAgentRequestInvoicesResult.status === 'fulfilled' ? allAgentRequestInvoicesResult.value : [];
    if (allAgentRequestInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch agent request invoices:', allAgentRequestInvoicesResult.reason);
    }

    const allManualInvoices = allManualInvoicesResult.status === 'fulfilled' ? allManualInvoicesResult.value : [];
    if (allManualInvoicesResult.status === 'rejected') {
      console.error('Failed to fetch manual invoices:', allManualInvoicesResult.reason);
    }

    // Combine and sort by issueDate descending
    const combinedInvoices = [
      ...allInvoices,
      ...allTransportationInvoices.map(inv => ({ ...inv, hotelName: 'Transportation' })),
      ...allServiceOrderInvoices.map(inv => ({ ...inv, hotelName: 'Service Order' })),
      ...allCustomLaInvoices.map(inv => ({ ...inv, hotelName: inv.hotelName ? `Custom LA (${inv.hotelName})` : 'Custom LA' })),
      ...allMuthowifInvoices.map(inv => ({ ...inv, hotelName: 'Muthowif (' + (inv.hotelName || 'Order') + ')' })),
      ...allAgentRequestInvoices.map(inv => ({ ...inv, hotelName: 'Agent Request (' + (inv.hotelName || 'Service') + ')' })),
      ...allManualInvoices
    ].sort((a, b) => {
      const dateA = a.issueDate ? new Date(a.issueDate).getTime() : 0;
      const dateB = b.issueDate ? new Date(b.issueDate).getTime() : 0;
      return dateB - dateA;
    });

    return c.json({
      success: true,
      data: combinedInvoices,
    });
  } catch (error) {
    console.error('Error fetching invoices:', error);
    return c.json({ error: 'Failed to fetch invoices' }, 500);
  }
});

export interface ManualInvoicePaymentTerm {
  termNumber: number;
  label: string;
  percentage: number;
  amount: number;
  dueDate?: string;
  notes?: string;
  idrAmount?: number;
  exchangeRate?: number;
}

export function normalizePaymentTerms(
  rawTerms: any,
  totalAmount: number,
  issueDate: Date,
  dueDate: Date
): ManualInvoicePaymentTerm[] | null {
  if (!Array.isArray(rawTerms) || rawTerms.length === 0) {
    return null;
  }

  return rawTerms.map((t: any, idx: number) => {
    const termNumber = parseInt(t.termNumber) || idx + 1;
    const percentage = Math.max(0, parseFloat(t.percentage) || 0);
    const rawAmt = parseFloat(t.amount);
    const amount = !isNaN(rawAmt) && rawAmt > 0
      ? Math.round(rawAmt * 100) / 100
      : Math.round((percentage / 100) * totalAmount * 100) / 100;
    const label = (t.label || '').trim() || (idx === 0 ? 'Termin #1 (Uang Muka / DP)' : (idx === rawTerms.length - 1 ? `Termin #${termNumber} (Pelunasan)` : `Termin #${termNumber}`));
    const termDueDate = t.dueDate ? (new Date(t.dueDate).toISOString().split('T')[0] || '') : (dueDate.toISOString().split('T')[0] || '');
    const rawIdr = parseFloat(t.idrAmount);
    const idrAmount = !isNaN(rawIdr) && rawIdr > 0 ? Math.round(rawIdr) : undefined;
    const rawRate = parseFloat(t.exchangeRate);
    const exchangeRate = !isNaN(rawRate) && rawRate > 0 ? Math.round(rawRate * 100) / 100 : undefined;
    return {
      termNumber,
      label,
      percentage: percentage || (totalAmount > 0 ? Math.round((amount / totalAmount) * 1000) / 10 : 0),
      amount,
      dueDate: termDueDate,
      notes: (t.notes || '').trim() || undefined,
      idrAmount,
      exchangeRate,
    };
  });
}

// ==============================
// MERGE INVOICE ENDPOINTS
// ==============================

type InvoiceSourceType = 'hotel' | 'transportation' | 'service_order' | 'custom_la' | 'muthowif' | 'agent_request' | 'manual';

interface MergeInvoiceSource {
  id?: number;
  type?: InvoiceSourceType;
  number?: string;
  description?: string;
  quantity?: number;
}

// Helper: fetch invoice detail by type
async function fetchInvoiceByTypeAndId(source: MergeInvoiceSource) {
  const type = source.type || (source.number ? detectInvoiceType(source.number) : 'hotel');
  switch (type) {
    case 'hotel': {
      const condition = source.number ? eq(invoices.number, source.number) : (source.id ? eq(invoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: invoices.id,
          number: invoices.number,
          bookingId: invoices.bookingId,
          amount: invoices.amount,
          currency: invoices.currency,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          status: invoices.status,
          bookingCode: bookings.code,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: bookings.hotelName,
          city: bookings.city,
          quantity: sql<number>`COALESCE((SELECT SUM(bi.room_count) FROM booking_items bi WHERE bi.booking_id = ${invoices.bookingId}), 1)::integer`,
        })
        .from(invoices)
        .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
        .leftJoin(clients, eq(bookings.clientId, clients.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'hotel' as const } : null;
    }
    case 'transportation': {
      const condition = source.number ? eq(transportationInvoices.number, source.number) : (source.id ? eq(transportationInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: transportationInvoices.id,
          number: transportationInvoices.number,
          bookingId: transportationInvoices.transportationBookingId,
          amount: transportationInvoices.amount,
          currency: transportationInvoices.currency,
          issueDate: transportationInvoices.issueDate,
          dueDate: transportationInvoices.dueDate,
          status: transportationInvoices.status,
          bookingCode: transportationBookings.number,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: transportationBookings.customerName,
          city: transportationBookings.status,
          quantity: sql<number>`1::integer`,
        })
        .from(transportationInvoices)
        .leftJoin(transportationBookings, eq(transportationInvoices.transportationBookingId, transportationBookings.id))
        .leftJoin(clients, eq(transportationBookings.clientId, clients.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'transportation' as const } : null;
    }
    case 'service_order': {
      const condition = source.number ? eq(serviceOrderInvoices.number, source.number) : (source.id ? eq(serviceOrderInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: serviceOrderInvoices.id,
          number: serviceOrderInvoices.number,
          bookingId: serviceOrderInvoices.serviceOrderId,
          amount: serviceOrderInvoices.amount,
          currency: serviceOrderInvoices.currency,
          issueDate: serviceOrderInvoices.issueDate,
          dueDate: serviceOrderInvoices.dueDate,
          status: serviceOrderInvoices.status,
          bookingCode: serviceOrders.number,
          clientName: clients.name,
          clientEmail: clients.email,
          productType: serviceOrders.productType,
          totalPeople: serviceOrders.totalPeople,
          servicePackage: serviceOrders.servicePackage,
          groupLeaderName: serviceOrders.groupLeaderName,
          hotelName: serviceOrders.productType,
          city: serviceOrders.status,
          meta: serviceOrders.meta,
          quantity: sql<number>`COALESCE(${serviceOrders.totalPeople}, 1)::integer`,
        })
        .from(serviceOrderInvoices)
        .leftJoin(serviceOrders, eq(serviceOrderInvoices.serviceOrderId, serviceOrders.id))
        .leftJoin(clients, eq(serviceOrders.clientId, clients.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'service_order' as const } : null;
    }
    case 'custom_la': {
      const condition = source.number ? eq(customLaInvoices.number, source.number) : (source.id ? eq(customLaInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: customLaInvoices.id,
          number: customLaInvoices.number,
          bookingId: customLaInvoices.customLaRequestId,
          amount: customLaInvoices.amount,
          currency: customLaInvoices.currency,
          issueDate: customLaInvoices.issueDate,
          dueDate: customLaInvoices.dueDate,
          status: customLaInvoices.status,
          bookingCode: customLaRequests.number,
          clientName: clients.name,
          clientEmail: clients.email,
          travelName: customLaRequests.travelName,
          hotelName: customLaRequests.travelName,
          city: customLaRequests.status,
          totalPax: customLaRequests.totalPax,
          quantity: sql<number>`COALESCE(${customLaRequests.totalPax}, 1)::integer`,
        })
        .from(customLaInvoices)
        .leftJoin(customLaRequests, eq(customLaInvoices.customLaRequestId, customLaRequests.id))
        .leftJoin(clients, eq(customLaRequests.clientId, clients.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'custom_la' as const } : null;
    }
    case 'muthowif': {
      const condition = source.number ? eq(muthowifInvoices.number, source.number) : (source.id ? eq(muthowifInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: muthowifInvoices.id,
          number: muthowifInvoices.number,
          bookingId: muthowifInvoices.muthowifBookingId,
          amount: muthowifInvoices.amount,
          currency: muthowifInvoices.currency,
          issueDate: muthowifInvoices.issueDate,
          dueDate: muthowifInvoices.dueDate,
          status: muthowifInvoices.status,
          bookingCode: muthowifBookings.number,
          clientName: clients.name,
          clientEmail: clients.email,
          events: sql`${muthowifBookings.events}::text`,
          hotelName: sql`${muthowifBookings.events}::text`,
          city: muthowifBookings.status,
          totalPax: muthowifBookings.totalPax,
          quantity: sql<number>`COALESCE(${muthowifBookings.totalPax}, 1)::integer`,
        })
        .from(muthowifInvoices)
        .leftJoin(muthowifBookings, eq(muthowifInvoices.muthowifBookingId, muthowifBookings.id))
        .leftJoin(clients, eq(muthowifBookings.clientId, clients.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'muthowif' as const } : null;
    }
    case 'agent_request': {
      const condition = source.number ? eq(agentRequestInvoices.number, source.number) : (source.id ? eq(agentRequestInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: agentRequestInvoices.id,
          number: agentRequestInvoices.number,
          bookingId: agentRequestInvoices.agentRequestId,
          amount: agentRequestInvoices.amount,
          currency: agentRequestInvoices.currency,
          issueDate: agentRequestInvoices.issueDate,
          dueDate: agentRequestInvoices.dueDate,
          status: agentRequestInvoices.status,
          bookingCode: agentRequests.requestNumber,
          clientName: user.name,
          clientEmail: user.email,
          title: agentRequests.title,
          serviceType: agentRequests.serviceType,
          hotelName: agentRequests.title,
          city: agentRequests.serviceType,
          quantity: sql<number>`1::integer`,
        })
        .from(agentRequestInvoices)
        .leftJoin(agentRequests, eq(agentRequestInvoices.agentRequestId, agentRequests.id))
        .leftJoin(user, eq(agentRequests.agentId, user.id))
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'agent_request' as const } : null;
    }
    case 'manual': {
      const condition = source.number ? eq(manualInvoices.number, source.number) : (source.id ? eq(manualInvoices.id, source.id) : undefined);
      if (!condition) return null;
      const rows = await db
        .select({
          id: manualInvoices.id,
          number: manualInvoices.number,
          bookingId: manualInvoices.id,
          amount: manualInvoices.amount,
          currency: manualInvoices.currency,
          issueDate: manualInvoices.issueDate,
          dueDate: manualInvoices.dueDate,
          status: manualInvoices.status,
          bookingCode: sql`'MANUAL'`,
          clientName: manualInvoices.clientName,
          clientEmail: manualInvoices.clientEmail,
          title: manualInvoices.title,
          hotelName: sql`COALESCE(${manualInvoices.title}, 'Invoice Manual')`,
          city: sql`'Manual'`,
          items: manualInvoices.items,
        })
        .from(manualInvoices)
        .where(condition)
        .limit(1);
      return rows[0] ? { ...rows[0], type: 'manual' as const } : null;
    }
    default:
      return null;
  }
}

// Helper: build clean, client-friendly item description without invoice number
function buildMergedItemDescription(invoice: any): string {
  const type = invoice.type;

  if (type === 'service_order') {
    const rawType = String(invoice.productType || invoice.hotelName || '').toLowerCase();
    let name = 'Layanan Service Order';
    if (rawType === 'visa_siskopatuh') {
      name = 'Penerbitan Visa Umrah & SISKOPATUH';
    } else if (rawType.includes('siskopatuh')) {
      name = 'Layanan SISKOPATUH';
    } else if (rawType.includes('visa')) {
      name = 'Penerbitan Visa Umrah';
    } else if (rawType.includes('hotel')) {
      name = 'Reservasi Hotel';
    } else if (rawType.includes('transport')) {
      name = 'Layanan Transportasi';
    } else if (rawType.includes('custom_la')) {
      name = 'Layanan Custom LA';
    } else if (rawType.includes('muthowif')) {
      name = 'Layanan Muthowif';
    } else if (invoice.productType) {
      name = `Layanan ${String(invoice.productType).replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase())}`;
    }

    const pkg = invoice.servicePackage ? `Paket ${invoice.servicePackage}` : '';
    return pkg ? `${name} (${pkg})` : name;
  }

  if (type === 'hotel') {
    const hotel = invoice.hotelName && invoice.hotelName !== '-' ? invoice.hotelName : 'Hotel';
    const city = invoice.city && invoice.city !== '-' ? invoice.city : '';
    return city ? `Pemesanan Hotel ${hotel} (${city})` : `Pemesanan Hotel ${hotel}`;
  }

  if (type === 'transportation') {
    return 'Layanan Transportasi & Operasional';
  }

  if (type === 'custom_la') {
    const travel = invoice.travelName || (invoice.hotelName && invoice.hotelName !== '-' ? invoice.hotelName : '');
    return travel ? `Paket Land Arrangement (LA) — ${travel}` : 'Paket Land Arrangement (LA)';
  }

  if (type === 'muthowif') {
    const rawEvent = invoice.events || invoice.hotelName;
    const cleanEvent = rawEvent && rawEvent !== '-' ? rawEvent.replace(/[{}"[\]]/g, '').trim() : '';
    return cleanEvent ? `Layanan Muthowif (${cleanEvent})` : 'Layanan Muthowif / Pembimbing Ibadah';
  }

  if (type === 'agent_request') {
    const title = invoice.title || invoice.hotelName;
    if (title && title !== '-' && title !== 'Agent Request') {
      return title;
    }
    const sType = invoice.serviceType || invoice.city;
    return sType && sType !== '-' ? `Layanan Permintaan Agen (${sType})` : 'Layanan Permintaan Agen';
  }

  if (type === 'manual') {
    const title = invoice.title || invoice.hotelName;
    if (title && title !== '-' && title !== 'Invoice Manual') {
      return title;
    }
    return 'Layanan / Tagihan Tambahan';
  }

  return invoice.hotelName && invoice.hotelName !== '-' ? invoice.hotelName : 'Layanan Tambahan';
}

// Helper: extract quantity from invoice
function extractInvoiceQuantity(invoice: any): number {
  if (invoice.type === 'transportation') {
    return 1;
  }
  if (invoice.type === 'service_order') {
    const people = invoice.totalPeople != null ? Number(invoice.totalPeople) : (invoice.quantity != null ? Number(invoice.quantity) : 0);
    return people > 0 ? people : 1;
  }
  if (invoice.type === 'custom_la' || invoice.type === 'muthowif') {
    const pax = invoice.totalPax != null ? Number(invoice.totalPax) : (invoice.quantity != null ? Number(invoice.quantity) : 0);
    return pax > 0 ? pax : 1;
  }
  if (invoice.type === 'hotel') {
    const q = invoice.quantity != null ? Number(invoice.quantity) : 0;
    return q > 0 ? q : 1;
  }
  if (invoice.type === 'manual') {
    if (Array.isArray(invoice.items) && invoice.items.length > 0) {
      const q = invoice.items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 1), 0);
      return q > 0 ? q : 1;
    }
  }
  if (invoice.quantity != null && Number(invoice.quantity) > 0) {
    return Number(invoice.quantity);
  }
  return 1;
}

// Helper: determine invoice type from invoice number prefix
function detectInvoiceType(invoiceNumber: string): InvoiceSourceType {
  if (invoiceNumber.startsWith('TI-')) return 'transportation';
  if (invoiceNumber.startsWith('SOI-') || invoiceNumber.startsWith('SO-INV-')) return 'service_order';
  if (invoiceNumber.startsWith('LA-INV-')) return 'custom_la';
  if (invoiceNumber.startsWith('MBI-')) return 'muthowif';
  if (invoiceNumber.startsWith('INV-AR-')) return 'agent_request';
  if (invoiceNumber.startsWith('INV-MAN-') || invoiceNumber.startsWith('INV-MRG-')) return 'manual';
  return 'hotel';
}

const VEHICLE_TYPE_LABELS: Record<string, string> = {
  sedan: 'Sedan',
  suv: 'SUV',
  van: 'Van',
  bus: 'Bus',
  minibus: 'Minibus',
  staria: 'Hyundai Staria',
  hiace: 'Toyota Hiace',
  gmc: 'GMC Yukon',
  coaster: 'Coaster',
  hhr_train: 'HHR Train',
};

function formatVehicleTypeLabel(vehicleType?: string | null): string {
  if (!vehicleType) return '';
  const key = String(vehicleType).toLowerCase();
  return VEHICLE_TYPE_LABELS[key] || String(vehicleType).toUpperCase();
}

function formatTransportRoutePickup(pickupDateTime?: Date | string | null): string {
  if (!pickupDateTime) return '';
  const d = new Date(pickupDateTime);
  if (isNaN(d.getTime())) return '';
  return (
    d.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }) +
    ', ' +
    d.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  );
}

interface MergedLineItemPreview {
  itemKey: string;
  routeId?: number;
  description: string;
  notes: string;
  quantity: number;
  originalAmount: string;
  convertedAmount: string;
  unitPrice: string;
}

async function buildTransportationRouteLineItems(params: {
  bookingId: number;
  originalInvoiceAmount: number;
  convertedInvoiceAmount: number;
  fromCurrency: string;
  targetCurrency: string;
  exchangeRate: number;
  customDescriptions?: Record<string, string>;
}): Promise<MergedLineItemPreview[]> {
  const routes = await db
    .select()
    .from(transportationRoutes)
    .where(eq(transportationRoutes.transportationBookingId, params.bookingId))
    .orderBy(asc(transportationRoutes.pickupDateTime), asc(transportationRoutes.id));

  if (routes.length === 0) return [];

  const routePrices = routes.map((r) => parseFloat(String(r.price)) || 0);
  const routesSum = routePrices.reduce((sum, p) => sum + p, 0);

  // Only itemize per route when each route has a positive price matching the invoice total
  const allPositive = routePrices.every((p) => p > 0);
  if (!allPositive || Math.abs(routesSum - params.originalInvoiceAmount) > 0.05) {
    return [];
  }

  const isIdr = params.targetCurrency === 'IDR';
  const roundAmt = (val: number) => (isIdr ? Math.round(val) : Math.round(val * 100) / 100);
  const customMap = params.customDescriptions || {};

  let runningConverted = 0;

  return routes.map((route, idx) => {
    const origAmt = routePrices[idx] || 0;
    const isLast = idx === routes.length - 1;
    const convAmt = isLast
      ? roundAmt(params.convertedInvoiceAmount - runningConverted)
      : roundAmt(origAmt * params.exchangeRate);
    runningConverted = roundAmt(runningConverted + convAmt);

    const vehicleLabel = formatVehicleTypeLabel(route.vehicleType);
    const defaultDesc = vehicleLabel
      ? `Transportasi (${vehicleLabel}): ${route.originLocation} - ${route.destinationLocation}`
      : `Transportasi: ${route.originLocation} - ${route.destinationLocation}`;

    const itemKey = String(route.id);
    const customDesc = customMap[itemKey];
    const description = (customDesc && customDesc.trim()) || defaultDesc;

    const pickupStr = formatTransportRoutePickup(route.pickupDateTime);
    const convNote =
      params.fromCurrency !== params.targetCurrency
        ? `Original: ${params.fromCurrency} ${origAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })} x Kurs ${params.exchangeRate}`
        : '';
    const notes = [pickupStr, convNote].filter(Boolean).join(' | ');

    return {
      itemKey,
      routeId: route.id,
      description,
      notes,
      quantity: 1,
      originalAmount: origAmt.toFixed(2),
      convertedAmount: convAmt.toFixed(2),
      unitPrice: convAmt.toFixed(2),
    };
  });
}

function buildServiceOrderLineItems(params: {
  meta: any;
  totalPeople: number;
  originalInvoiceAmount: number;
  convertedInvoiceAmount: number;
  fromCurrency: string;
  targetCurrency: string;
  exchangeRate: number;
  customDescriptions?: Record<string, string>;
}): MergedLineItemPreview[] {
  const bundleItems: any[] = Array.isArray(params.meta?.bundleItems) ? params.meta.bundleItems : [];
  if (bundleItems.length <= 1) return [];

  const parsedItems = bundleItems.map((bItem: any) => {
    const pax = parseInt(String(bItem.pax ?? params.totalPeople ?? 1), 10) || 1;
    const origUnitPrice = parseFloat(String(bItem.unitPriceUSD ?? 0)) || 0;
    const origLineTotal =
      bItem.lineTotalUSD !== undefined
        ? parseFloat(String(bItem.lineTotalUSD)) || 0
        : Math.round(origUnitPrice * pax * 100) / 100;
    return { bItem, pax, origLineTotal };
  });

  const bundleSum = parsedItems.reduce((sum, item) => sum + item.origLineTotal, 0);
  if (Math.abs(bundleSum - params.originalInvoiceAmount) > 0.05) {
    return [];
  }

  const isIdr = params.targetCurrency === 'IDR';
  const roundAmt = (val: number) => (isIdr ? Math.round(val) : Math.round(val * 100) / 100);
  const customMap = params.customDescriptions || {};

  let runningConverted = 0;

  return parsedItems.map(({ bItem, pax, origLineTotal }, idx) => {
    const isLast = idx === parsedItems.length - 1;
    const convAmt = isLast
      ? roundAmt(params.convertedInvoiceAmount - runningConverted)
      : roundAmt(origLineTotal * params.exchangeRate);
    runningConverted = roundAmt(runningConverted + convAmt);

    const unitPrice = pax > 0 ? Number((convAmt / pax).toFixed(2)) : convAmt;

    const defaultName =
      bItem.name ||
      (bItem.productType === 'siskopatuh'
        ? 'SISKOPATUH'
        : bItem.productType === 'brn'
          ? 'BRN'
          : 'Visa Umrah');

    const defaultNote =
      bItem.description ||
      (bItem.productType === 'siskopatuh'
        ? 'Pendaftaran SISKOPATUH'
        : bItem.productType === 'brn'
          ? 'Booking Reference Number (BRN)'
          : 'Penerbitan Visa Umrah Elektronik');

    const itemKey = `so-${idx}-${bItem.productType || 'item'}`;
    const customDesc = customMap[itemKey];
    const description = (customDesc && customDesc.trim()) || defaultName;

    const convNote =
      params.fromCurrency !== params.targetCurrency
        ? `Original: ${params.fromCurrency} ${origLineTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} x Kurs ${params.exchangeRate}`
        : '';
    const notes = [defaultNote, convNote].filter(Boolean).join(' | ');

    return {
      itemKey,
      description,
      notes,
      quantity: pax,
      originalAmount: origLineTotal.toFixed(2),
      convertedAmount: convAmt.toFixed(2),
      unitPrice: unitPrice.toFixed(2),
    };
  });
}

const SAR_PER_USD = 3.75;

// Helper: convert amount to target currency
async function convertToTargetCurrency(
  amount: number,
  fromCurrency: string,
  targetCurrency: string,
  exchangeRates: Record<string, number>
): Promise<{ convertedAmount: number; exchangeRate: number }> {
  const from = fromCurrency.toUpperCase();
  const to = targetCurrency.toUpperCase();

  if (from === to) {
    return { convertedAmount: amount, exchangeRate: 1 };
  }

  // Use cached exchange rates if available
  const key = `${from}_to_${to}`;
  const reverseKey = `${to}_to_${from}`;

  if (exchangeRates[key]) {
    return { convertedAmount: Math.round(amount * exchangeRates[key] * 100) / 100, exchangeRate: exchangeRates[key] };
  }
  if (exchangeRates[reverseKey]) {
    const rate = 1 / exchangeRates[reverseKey];
    return { convertedAmount: Math.round(amount * rate * 100) / 100, exchangeRate: rate };
  }

  // Fetch exchange rates if not cached
  // Convert via IDR as intermediary
  if (from === 'SAR' && to === 'IDR') {
    const { getCurrentSarToIdrRate } = await import('../services/ExchangeRateService');
    const rateData = await getCurrentSarToIdrRate();
    exchangeRates[key] = rateData.rate;
    return { convertedAmount: Math.round(amount * rateData.rate), exchangeRate: rateData.rate };
  }
  if (from === 'IDR' && to === 'SAR') {
    const { getCurrentSarToIdrRate } = await import('../services/ExchangeRateService');
    const rateData = await getCurrentSarToIdrRate();
    const rate = 1 / rateData.rate;
    exchangeRates[key] = rate;
    return { convertedAmount: Math.round(amount * rate * 100) / 100, exchangeRate: rate };
  }
  if (from === 'USD' && to === 'IDR') {
    const { getCurrentUsdToIdrRate } = await import('../services/ExchangeRateService');
    const rateData = await getCurrentUsdToIdrRate();
    exchangeRates[key] = rateData.rate;
    return { convertedAmount: Math.round(amount * rateData.rate), exchangeRate: rateData.rate };
  }
  if (from === 'IDR' && to === 'USD') {
    const { getCurrentUsdToIdrRate } = await import('../services/ExchangeRateService');
    const rateData = await getCurrentUsdToIdrRate();
    const rate = 1 / rateData.rate;
    exchangeRates[key] = rate;
    return { convertedAmount: Math.round(amount * rate * 100) / 100, exchangeRate: rate };
  }
  // SAR <-> USD: fixed peg, 1 USD = 3.75 SAR
  if (from === 'SAR' && to === 'USD') {
    const rate = 1 / SAR_PER_USD;
    exchangeRates[key] = rate;
    return { convertedAmount: Math.round(amount * rate * 100) / 100, exchangeRate: rate };
  }
  if (from === 'USD' && to === 'SAR') {
    const rate = SAR_PER_USD;
    exchangeRates[key] = rate;
    return { convertedAmount: Math.round(amount * rate * 100) / 100, exchangeRate: rate };
  }

  // Fallback: no conversion possible
  console.warn(`No exchange rate available for ${from} -> ${to}, using 1:1`);
  return { convertedAmount: amount, exchangeRate: 1 };
}

// POST /api/invoices/merge/preview - Preview merge results without saving
type MergeBookingServiceType = 'hotel' | 'transportation' | 'muthowif';

// Unique per call even when several invoices are created in the same millisecond
const sourceInvoiceNumber = (prefix: string, index: number) =>
  `${prefix}-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}${index}`;

/**
 * Returns the active invoice of a booking, creating a draft one when the booking has none yet,
 * so bookings can be billed together without opening each module first.
 */
async function getOrCreateBookingInvoice(serviceType: MergeBookingServiceType, bookingId: number, index: number) {
  const issueDate = new Date();
  const dueDate = new Date(issueDate.getTime() + 7 * 24 * 60 * 60 * 1000);
  const notCancelled = (statusColumn: any) => sql`${statusColumn} != 'cancelled'`;

  if (serviceType === 'hotel') {
    const [existing] = await db.select({ id: invoices.id, number: invoices.number }).from(invoices)
      .where(sql`${eq(invoices.bookingId, bookingId)} AND ${notCancelled(invoices.status)}`)
      .orderBy(desc(invoices.id)).limit(1);
    if (existing) return { ...existing, type: serviceType, created: false };

    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    if (!booking) return null;
    // Hotel invoices include extra service items (visa, bus, ...), same as POST /api/invoices
    const extras = await db.select().from(bookingServiceItems).where(eq(bookingServiceItems.bookingId, bookingId));
    const extraTotal = extras.reduce((sum, item) => sum + (Number((item as any).subtotal ?? 0) || 0), 0);

    const [created] = await db.insert(invoices).values({
      number: generateInvoiceNumber().replace(/(\d+)$/, `$1${index}`),
      bookingId,
      amount: ((Number(booking.totalAmount) || 0) + extraTotal).toFixed(2),
      currency: 'SAR',
      issueDate,
      dueDate,
      status: 'draft',
      pdfUrl: null,
    }).returning({ id: invoices.id, number: invoices.number });
    return { ...created!, type: serviceType, created: true };
  }

  if (serviceType === 'transportation') {
    const [existing] = await db.select({ id: transportationInvoices.id, number: transportationInvoices.number }).from(transportationInvoices)
      .where(sql`${eq(transportationInvoices.transportationBookingId, bookingId)} AND ${notCancelled(transportationInvoices.status)}`)
      .orderBy(desc(transportationInvoices.createdAt)).limit(1);
    if (existing) return { ...existing, type: serviceType, created: false };

    const [booking] = await db.select().from(transportationBookings).where(eq(transportationBookings.id, bookingId)).limit(1);
    if (!booking) return null;
    const [created] = await db.insert(transportationInvoices).values({
      number: sourceInvoiceNumber('TI', index),
      transportationBookingId: bookingId,
      amount: booking.totalAmount || '0',
      currency: booking.currency || 'SAR',
      issueDate,
      dueDate,
      status: 'draft',
    }).returning({ id: transportationInvoices.id, number: transportationInvoices.number });
    return { ...created!, type: serviceType, created: true };
  }

  const [existing] = await db.select({ id: muthowifInvoices.id, number: muthowifInvoices.number }).from(muthowifInvoices)
    .where(sql`${eq(muthowifInvoices.muthowifBookingId, bookingId)} AND ${notCancelled(muthowifInvoices.status)}`)
    .orderBy(desc(muthowifInvoices.createdAt)).limit(1);
  if (existing) return { ...existing, type: serviceType, created: false };

  const [booking] = await db.select().from(muthowifBookings).where(eq(muthowifBookings.id, bookingId)).limit(1);
  if (!booking) return null;
  const [created] = await db.insert(muthowifInvoices).values({
    number: sourceInvoiceNumber('MBI', index),
    muthowifBookingId: bookingId,
    amount: booking.totalAmount,
    currency: booking.currency || 'SAR',
    issueDate,
    dueDate,
    status: 'draft',
  }).returning({ id: muthowifInvoices.id, number: muthowifInvoices.number });
  return { ...created!, type: serviceType, created: true };
}

// POST /api/invoices/merge/from-bookings - Resolve bookings to invoices (auto-creating drafts) for a combined bill
invoiceRoutes.post('/merge/from-bookings', requireAdminOrFinance, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const selections: Array<{ serviceType: MergeBookingServiceType; id: number }> = Array.isArray(body?.bookings) ? body.bookings : [];
    const allowedTypes: MergeBookingServiceType[] = ['hotel', 'transportation', 'muthowif'];

    const unique = selections.filter((sel, i) =>
      allowedTypes.includes(sel.serviceType) && Number.isInteger(sel.id) &&
      selections.findIndex((o) => o.serviceType === sel.serviceType && o.id === sel.id) === i
    );
    if (unique.length < 2) {
      return c.json({ error: 'Pilih minimal 2 booking untuk dibuatkan tagihan gabungan' }, 400);
    }

    // Invoices already billed inside another active merged invoice, to warn about double billing
    const activeMerged = await db.select({ number: manualInvoices.number, meta: manualInvoices.meta, status: manualInvoices.status })
      .from(manualInvoices)
      .where(sql`${manualInvoices.meta} ->> 'isMerged' = 'true' AND ${manualInvoices.status} != 'cancelled'`);
    const mergedInto = (type: string, invoiceId: number) =>
      activeMerged.find((m) => ((m.meta as any)?.sourceInvoices || []).some((src: any) => src.invoiceType === type && src.invoiceId === invoiceId))?.number || null;

    const resolved: any[] = [];
    const warnings: string[] = [];

    for (const [index, sel] of unique.entries()) {
      const ref = await getOrCreateBookingInvoice(sel.serviceType, sel.id, index);
      if (!ref) {
        warnings.push(`Booking ${sel.serviceType} #${sel.id} tidak ditemukan`);
        continue;
      }
      const invoice = await fetchInvoiceByTypeAndId({ id: ref.id, type: ref.type });
      if (!invoice) continue;

      const alreadyMergedInto = mergedInto(ref.type, ref.id);
      if (alreadyMergedInto) {
        warnings.push(`${invoice.number} (${invoice.bookingCode}) sudah ditagih di ${alreadyMergedInto}`);
      }
      resolved.push({ ...invoice, created: ref.created, alreadyMergedInto });
    }

    return c.json({
      success: true,
      data: {
        invoices: resolved,
        createdCount: resolved.filter((r) => r.created).length,
        warnings,
      },
    });
  } catch (error) {
    console.error('Error preparing merge from bookings:', error);
    return c.json({ error: 'Gagal menyiapkan tagihan gabungan dari booking' }, 500);
  }
});

invoiceRoutes.post('/merge/preview', requireAdminOrFinance, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { invoices: invoiceSelections, targetCurrency = 'SAR' } = body;

    if (!Array.isArray(invoiceSelections) || invoiceSelections.length < 2) {
      return c.json({ error: 'Minimal 2 invoice untuk merge' }, 400);
    }

    const exchangeRates: Record<string, number> = {};
    const items: any[] = [];
    const warnings: string[] = [];
    const uniqueClients = new Set<string>();
    let totalAmount = 0;

    for (const sel of invoiceSelections) {
      const invoice = await fetchInvoiceByTypeAndId({
        id: sel.id,
        type: sel.type || detectInvoiceType(sel.number || ''),
      });

      if (!invoice) {
        warnings.push(`Invoice ID ${sel.id} (${sel.type}) tidak ditemukan`);
        continue;
      }

      const originalAmount = parseFloat(invoice.amount as string) || 0;
      const fromCurrency = ((invoice.currency as string) || 'SAR').toUpperCase();
      const to = targetCurrency.toUpperCase();

      const { convertedAmount, exchangeRate } = await convertToTargetCurrency(
        originalAmount, fromCurrency, to, exchangeRates
      );

      if ((invoice.status as string) === 'cancelled') {
        warnings.push(`Invoice ${invoice.number} berstatus CANCELLED dan tidak bisa di-merge`);
        continue;
      }
      if ((invoice.status as string) === 'paid') {
        warnings.push(`Invoice ${invoice.number} sudah berstatus PAID`);
      }

      const clientName = (invoice.clientName as string) || 'Unknown';
      uniqueClients.add(clientName);
      totalAmount += convertedAmount;

      const typeLabels: Record<string, string> = {
        hotel: 'Hotel Booking',
        transportation: 'Transportation',
        service_order: 'Service Order',
        custom_la: 'Custom LA',
        muthowif: 'Muthowif',
        agent_request: 'Agent Request',
        manual: 'Manual Invoice',
      };

      const cleanDescription = (sel.description && String(sel.description).trim()) || buildMergedItemDescription(invoice);
      const defaultQty = extractInvoiceQuantity(invoice);
      const selQty = sel.quantity != null ? Number(sel.quantity) : 0;
      const quantity = invoice.type === 'transportation' ? 1 : (selQty > 0 ? selQty : defaultQty);
      const unitPrice = Number((convertedAmount / quantity).toFixed(2));
      const originalUnitPrice = Number((originalAmount / quantity).toFixed(2));

      const customLineItemDescs = sel.lineItemDescriptions || sel.routeDescriptions;

      let lineItems: MergedLineItemPreview[] | undefined;
      if (invoice.type === 'transportation' && invoice.bookingId) {
        lineItems = await buildTransportationRouteLineItems({
          bookingId: Number(invoice.bookingId),
          originalInvoiceAmount: originalAmount,
          convertedInvoiceAmount: convertedAmount,
          fromCurrency,
          targetCurrency: to,
          exchangeRate,
          customDescriptions: customLineItemDescs,
        });
      } else if (invoice.type === 'service_order') {
        lineItems = buildServiceOrderLineItems({
          meta: (invoice as any).meta,
          totalPeople: Number((invoice as any).totalPeople || invoice.quantity || 1),
          originalInvoiceAmount: originalAmount,
          convertedInvoiceAmount: convertedAmount,
          fromCurrency,
          targetCurrency: to,
          exchangeRate,
          customDescriptions: customLineItemDescs,
        });
      }

      items.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        type: invoice.type,
        typeLabel: typeLabels[invoice.type] || invoice.type,
        description: cleanDescription,
        quantity,
        unitPrice: unitPrice.toFixed(2),
        originalAmount: originalAmount.toFixed(2),
        originalUnitPrice: originalUnitPrice.toFixed(2),
        originalCurrency: fromCurrency,
        convertedAmount: convertedAmount.toFixed(2),
        convertedCurrency: to,
        exchangeRate,
        clientName,
        bookingCode: invoice.bookingCode,
        status: invoice.status,
        ...(lineItems && lineItems.length > 0 ? { lineItems } : {}),
      });
    }

    return c.json({
      success: true,
      data: {
        items,
        totalAmount: totalAmount.toFixed(2),
        targetCurrency: targetCurrency.toUpperCase(),
        exchangeRates,
        uniqueClients: Array.from(uniqueClients),
        warnings,
      },
    });
  } catch (error) {
    console.error('Error previewing merge:', error);
    return c.json({ error: 'Gagal membuat preview merge invoice' }, 500);
  }
});

// POST /api/invoices/merge - Execute merge and create new merged invoice
invoiceRoutes.post('/merge', requireAdminOrFinance, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const {
      invoices: invoiceSelections,
      targetCurrency = 'SAR',
      clientName,
      clientEmail,
      clientPhone,
      clientAddress,
      title,
      dueDate,
      issueDate,
      notes,
    } = body;

    if (!Array.isArray(invoiceSelections) || invoiceSelections.length < 2) {
      return c.json({ error: 'Minimal 2 invoice untuk merge' }, 400);
    }
    if (!clientName || !clientName.trim()) {
      return c.json({ error: 'Nama client wajib diisi' }, 400);
    }
    if (!dueDate) {
      return c.json({ error: 'Tanggal jatuh tempo wajib diisi' }, 400);
    }

    const exchangeRates: Record<string, number> = {};
    const mergedItems: any[] = [];
    const sourceInvoices: any[] = [];
    let totalAmount = 0;

    for (const sel of invoiceSelections) {
      const invoice = await fetchInvoiceByTypeAndId({
        id: sel.id,
        type: sel.type || (sel.number ? detectInvoiceType(sel.number) : undefined),
        number: sel.number,
      });

      if (!invoice) {
        return c.json({ error: `Invoice ${sel.number || sel.id} tidak ditemukan` }, 404);
      }

      if ((invoice.status as string) === 'cancelled') {
        return c.json({ error: `Invoice ${invoice.number} berstatus CANCELLED, tidak bisa di-merge` }, 400);
      }

      const originalAmount = parseFloat(invoice.amount as string) || 0;
      const fromCurrency = ((invoice.currency as string) || 'SAR').toUpperCase();
      const to = targetCurrency.toUpperCase();

      const { convertedAmount, exchangeRate } = await convertToTargetCurrency(
        originalAmount, fromCurrency, to, exchangeRates
      );

      totalAmount += convertedAmount;

      const typeLabels: Record<string, string> = {
        hotel: 'Hotel Booking',
        transportation: 'Transportation',
        service_order: 'Service Order',
        custom_la: 'Custom LA',
        muthowif: 'Muthowif',
        agent_request: 'Agent Request',
        manual: 'Manual Invoice',
      };

      const cleanDescription = (sel.description && String(sel.description).trim()) || buildMergedItemDescription(invoice);
      const defaultQty = extractInvoiceQuantity(invoice);
      const selQty = sel.quantity != null ? Number(sel.quantity) : 0;
      const quantity = invoice.type === 'transportation' ? 1 : (selQty > 0 ? selQty : defaultQty);
      const unitPrice = Number((convertedAmount / quantity).toFixed(2));

      const customLineItemDescs = sel.lineItemDescriptions || sel.routeDescriptions;

      let expandedLineItems: MergedLineItemPreview[] = [];
      if (invoice.type === 'transportation' && invoice.bookingId) {
        expandedLineItems = await buildTransportationRouteLineItems({
          bookingId: Number(invoice.bookingId),
          originalInvoiceAmount: originalAmount,
          convertedInvoiceAmount: convertedAmount,
          fromCurrency,
          targetCurrency: to,
          exchangeRate,
          customDescriptions: customLineItemDescs,
        });
      } else if (invoice.type === 'service_order') {
        expandedLineItems = buildServiceOrderLineItems({
          meta: (invoice as any).meta,
          totalPeople: Number((invoice as any).totalPeople || invoice.quantity || 1),
          originalInvoiceAmount: originalAmount,
          convertedInvoiceAmount: convertedAmount,
          fromCurrency,
          targetCurrency: to,
          exchangeRate,
          customDescriptions: customLineItemDescs,
        });
      }

      if (expandedLineItems.length > 0) {
        for (const subItem of expandedLineItems) {
          const subSubtotal = parseFloat(subItem.convertedAmount) || 0;
          const subUnitPrice = parseFloat(subItem.unitPrice) || subSubtotal;
          mergedItems.push({
            description: subItem.description,
            quantity: subItem.quantity,
            unitPrice: subUnitPrice,
            subtotal: subSubtotal,
            notes: subItem.notes,
          });
        }
      } else {
        mergedItems.push({
          description: cleanDescription,
          quantity,
          unitPrice,
          subtotal: convertedAmount,
          notes: fromCurrency !== to
            ? `Original: ${fromCurrency} ${originalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })} × Kurs ${exchangeRate}`
            : '',
        });
      }

      sourceInvoices.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        invoiceType: invoice.type,
        quantity,
        unitPrice,
        originalAmount: originalAmount.toFixed(2),
        originalCurrency: fromCurrency,
        convertedAmount: convertedAmount.toFixed(2),
        convertedCurrency: to,
        exchangeRate,
        bookingCode: invoice.bookingCode,
        clientName: invoice.clientName,
        status: invoice.status,
      });
    }

    // Generate merged invoice number: INV-MRG-YYYY-XXXXXX
    const year = new Date().getFullYear();
    const randomSuffix = Math.floor(100000 + Math.random() * 900000);
    const invoiceNumber = `INV-MRG-${year}-${randomSuffix}`;

    const effectiveIssueDate = issueDate ? new Date(issueDate) : new Date();
    const effectiveDueDate = new Date(dueDate);

    const meta = {
      isMerged: true,
      sourceInvoices,
      mergedAt: new Date().toISOString(),
      targetCurrency: targetCurrency.toUpperCase(),
      exchangeRates,
    };

    const newInvoiceData = {
      number: invoiceNumber,
      clientId: null,
      clientName: clientName.trim(),
      clientEmail: clientEmail?.trim() || null,
      clientPhone: clientPhone?.trim() || null,
      clientAddress: clientAddress?.trim() || null,
      title: title?.trim() || `Merged Invoice (${sourceInvoices.length} invoices)`,
      amount: totalAmount.toFixed(2),
      paidAmount: '0.00',
      currency: targetCurrency.toUpperCase(),
      issueDate: effectiveIssueDate,
      dueDate: effectiveDueDate,
      status: 'draft' as const,
      items: mergedItems,
      paymentTerms: null,
      notes: notes?.trim() || null,
      pdfUrl: null as string | null,
      meta,
    };

    const [inserted] = await db.insert(manualInvoices).values(newInvoiceData as any).returning();
    if (!inserted) {
      throw new Error('Gagal menyimpan merged invoice');
    }

    // Generate PDF and upload to MinIO
    try {
      const pdfUrl = await generateManualInvoicePDF({
        ...inserted,
        items: mergedItems,
        paymentTerms: null,
        meta,
      });
      await db.update(manualInvoices).set({ pdfUrl }).where(eq(manualInvoices.id, inserted.id));
      inserted.pdfUrl = pdfUrl;
    } catch (pdfErr) {
      console.error('Failed to generate PDF for merged invoice:', pdfErr);
    }

    return c.json({
      success: true,
      message: `Berhasil menggabungkan ${sourceInvoices.length} invoice menjadi ${invoiceNumber}`,
      data: {
        id: inserted.id,
        number: inserted.number,
        amount: inserted.amount,
        currency: inserted.currency,
        sourceCount: sourceInvoices.length,
        pdfUrl: inserted.pdfUrl,
        downloadUrl: `/api/invoices/by-number/${invoiceNumber}`,
      },
    }, 201);
  } catch (error) {
    console.error('Error merging invoices:', error);
    return c.json({ error: 'Gagal menggabungkan invoice' }, 500);
  }
});

// POST /api/invoices/manual - Create manual invoice without booking
invoiceRoutes.post('/manual', requireAdminOrFinance, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const {
      clientId,
      clientName,
      clientEmail,
      clientPhone,
      clientAddress,
      title,
      dueDate,
      issueDate,
      currency = 'SAR',
      items,
      notes,
      paymentTerms
    } = body;

    if (!clientName || !clientName.trim()) {
      return c.json({ error: 'Nama client wajib diisi' }, 400);
    }

    if (!dueDate) {
      return c.json({ error: 'Tanggal jatuh tempo wajib diisi' }, 400);
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return c.json({ error: 'Minimal harus ada 1 item layanan' }, 400);
    }

    // Calculate item subtotals and total amount
    let totalAmount = 0;
    const validatedItems = items.map((item: any) => {
      const quantity = Math.max(1, parseInt(item.quantity) || 1);
      const unitPrice = Math.max(0, parseFloat(item.unitPrice) || 0);
      const subtotal = quantity * unitPrice;
      totalAmount += subtotal;
      return {
        description: (item.description || '').trim() || 'Item Layanan',
        quantity,
        unitPrice,
        subtotal,
        notes: (item.notes || '').trim() || ''
      };
    });

    // Generate unique invoice number: INV-MAN-YYYY-XXXXXX
    const year = new Date().getFullYear();
    const randomSuffix = Math.floor(100000 + Math.random() * 900000);
    const invoiceNumber = `INV-MAN-${year}-${randomSuffix}`;

    const effectiveIssueDate = issueDate ? new Date(issueDate) : new Date();
    const effectiveDueDate = new Date(dueDate);
    const normalizedTerms = normalizePaymentTerms(paymentTerms, totalAmount, effectiveIssueDate, effectiveDueDate);

    const newInvoiceData = {
      number: invoiceNumber,
      clientId: clientId ? parseInt(clientId) : null,
      clientName: clientName.trim(),
      clientEmail: clientEmail?.trim() || null,
      clientPhone: clientPhone?.trim() || null,
      clientAddress: clientAddress?.trim() || null,
      title: title?.trim() || null,
      amount: totalAmount.toFixed(2),
      paidAmount: '0.00',
      currency: (currency || 'SAR').toUpperCase(),
      issueDate: effectiveIssueDate,
      dueDate: effectiveDueDate,
      status: 'draft' as const,
      items: validatedItems,
      paymentTerms: normalizedTerms,
      notes: notes?.trim() || null,
      pdfUrl: null as string | null
    };

    const [inserted] = await db.insert(manualInvoices).values(newInvoiceData as any).returning();
    if (!inserted) {
      throw new Error('Gagal menyimpan data manual invoice');
    }

    // Generate PDF and upload to MinIO
    try {
      const pdfUrl = await generateManualInvoicePDF({
        ...inserted,
        items: validatedItems,
        paymentTerms: normalizedTerms,
      });
      await db.update(manualInvoices).set({ pdfUrl }).where(eq(manualInvoices.id, inserted.id));
      inserted.pdfUrl = pdfUrl;
    } catch (pdfErr) {
      console.error('Failed to generate PDF for manual invoice:', pdfErr);
    }

    return c.json({
      success: true,
      message: 'Invoice manual berhasil diterbitkan',
      data: inserted,
      downloadUrl: `/api/invoices/by-number/${invoiceNumber}`
    }, 201);
  } catch (error) {
    console.error('Error creating manual invoice:', error);
    return c.json({ error: 'Gagal membuat invoice manual' }, 500);
  }
});

// GET /api/invoices/manual/:id - Get full manual invoice details with payments and receipts
invoiceRoutes.get('/manual/:id', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'));
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid manual invoice ID' }, 400);
    }

    const [invoice] = await db
      .select()
      .from(manualInvoices)
      .where(eq(manualInvoices.id, id))
      .limit(1);

    if (!invoice) {
      return c.json({ error: 'Invoice manual tidak ditemukan' }, 404);
    }

    let clientData: any = null;
    let clientDepositBalance = 0;

    if (invoice.clientId) {
      const [foundClient] = await db.select().from(clients).where(eq(clients.id, invoice.clientId)).limit(1);
      clientData = foundClient || null;

      const [deposit] = await db.select().from(clientDeposits).where(eq(clientDeposits.clientId, invoice.clientId)).limit(1);
      if (deposit) {
        clientDepositBalance = parseFloat(deposit.currentBalance || '0');
      }
    }

    const payments = await db
      .select()
      .from(manualInvoicePayments)
      .where(eq(manualInvoicePayments.manualInvoiceId, id))
      .orderBy(manualInvoicePayments.paidAt);

    const receipts = await db
      .select()
      .from(manualInvoiceReceipts)
      .where(eq(manualInvoiceReceipts.manualInvoiceId, id))
      .orderBy(manualInvoiceReceipts.createdAt);

    const totalAmount = parseFloat(invoice.amount || '0');
    const paidAmount = parseFloat(invoice.paidAmount || '0');
    const remainingBalance = Math.max(0, totalAmount - paidAmount);

    const effectivePaymentTerms = (invoice.paymentTerms && Array.isArray(invoice.paymentTerms) && invoice.paymentTerms.length > 0)
      ? invoice.paymentTerms
      : null;

    return c.json({
      success: true,
      data: {
        ...invoice,
        paymentTerms: effectivePaymentTerms,
        client: clientData,
        summary: {
          totalAmount,
          paidAmount,
          remainingBalance,
          currency: invoice.currency || 'SAR',
          clientDepositBalance,
        },
        payments,
        receipts,
      }
    });
  } catch (error) {
    console.error('Error fetching manual invoice:', error);
    return c.json({ error: 'Gagal mengambil data manual invoice' }, 500);
  }
});

// PUT /api/invoices/manual/:id - Edit/update manual invoice
invoiceRoutes.put('/manual/:id', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'));
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid manual invoice ID' }, 400);
    }

    const [existing] = await db
      .select()
      .from(manualInvoices)
      .where(eq(manualInvoices.id, id))
      .limit(1);

    if (!existing) {
      return c.json({ error: 'Invoice manual tidak ditemukan' }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const {
      clientId,
      clientName,
      clientEmail,
      clientPhone,
      clientAddress,
      title,
      dueDate,
      issueDate,
      currency = 'SAR',
      items,
      notes,
      paymentTerms
    } = body;

    if (!clientName || !clientName.trim()) {
      return c.json({ error: 'Nama client wajib diisi' }, 400);
    }

    if (!dueDate) {
      return c.json({ error: 'Tanggal jatuh tempo wajib diisi' }, 400);
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return c.json({ error: 'Minimal harus ada 1 item layanan' }, 400);
    }

    let totalAmount = 0;
    const validatedItems = items.map((item: any) => {
      const quantity = Math.max(1, parseInt(item.quantity) || 1);
      const unitPrice = Math.max(0, parseFloat(item.unitPrice) || 0);
      const subtotal = quantity * unitPrice;
      totalAmount += subtotal;
      return {
        description: (item.description || '').trim() || 'Item Layanan',
        quantity,
        unitPrice,
        subtotal,
        notes: (item.notes || '').trim() || ''
      };
    });

    const currentPaid = parseFloat(existing.paidAmount || '0');
    let newStatus = existing.status;
    if (currentPaid >= totalAmount && totalAmount > 0) {
      newStatus = 'paid';
    } else if (currentPaid > 0) {
      newStatus = 'sent';
    }

    const effectiveIssueDate = issueDate ? new Date(issueDate) : existing.issueDate;
    const effectiveDueDate = new Date(dueDate);
    const normalizedTerms = normalizePaymentTerms(paymentTerms, totalAmount, effectiveIssueDate, effectiveDueDate);

    const updatePayload = {
      clientId: clientId ? parseInt(clientId) : null,
      clientName: clientName.trim(),
      clientEmail: clientEmail?.trim() || null,
      clientPhone: clientPhone?.trim() || null,
      clientAddress: clientAddress?.trim() || null,
      title: title?.trim() || null,
      amount: totalAmount.toFixed(2),
      currency: (currency || 'SAR').toUpperCase(),
      issueDate: effectiveIssueDate,
      dueDate: effectiveDueDate,
      status: newStatus,
      items: validatedItems,
      paymentTerms: normalizedTerms,
      notes: notes?.trim() || null,
      updatedAt: new Date(),
    };

    const [updated] = await db
      .update(manualInvoices)
      .set(updatePayload as any)
      .where(eq(manualInvoices.id, id))
      .returning();

    if (!updated) {
      return c.json({ error: 'Gagal memperbarui invoice manual' }, 500);
    }

    // Regenerate PDF
    try {
      const pdfUrl = await generateManualInvoicePDF({
        ...updated,
        items: validatedItems,
        paymentTerms: normalizedTerms,
      });
      await db.update(manualInvoices).set({ pdfUrl }).where(eq(manualInvoices.id, id));
      updated.pdfUrl = pdfUrl;
    } catch (pdfErr) {
      console.error('Failed to regenerate manual invoice PDF:', pdfErr);
    }

    return c.json({
      success: true,
      message: 'Invoice manual berhasil diperbarui',
      data: updated,
      downloadUrl: `/api/invoices/by-number/${updated.number}`
    });
  } catch (error) {
    console.error('Error updating manual invoice:', error);
    return c.json({ error: 'Gagal memperbarui invoice manual' }, 500);
  }
});

// POST /api/invoices/manual/:id/pay - Record payment for manual invoice
invoiceRoutes.post('/manual/:id/pay', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'));
    if (!id || isNaN(id)) return c.json({ error: 'Invalid manual invoice ID' }, 400);

    const body = await c.req.json().catch(() => ({}));
    const method = body?.method as 'bank_transfer' | 'deposit' | 'cash' | undefined;
    const amountNum = body?.amount !== undefined ? parseFloat(body.amount) : undefined;
    const referenceNumber: string | undefined = body?.referenceNumber;
    const description: string | undefined = body?.description;
    const autoGenerateReceipt: boolean = body?.autoGenerateReceipt !== false;
    const idrAmount: number | undefined = body?.idrAmount !== undefined ? parseFloat(body.idrAmount) : undefined;
    const exchangeRate: number | undefined = body?.exchangeRate !== undefined ? parseFloat(body.exchangeRate) : undefined;

    const allowedMethods = ['bank_transfer', 'deposit', 'cash'];
    if (!method || !allowedMethods.includes(method)) {
      return c.json({ error: 'Metode pembayaran tidak valid. Pilih: Transfer Bank, Saldo Deposit, atau Tunai' }, 400);
    }
    if (amountNum === undefined || isNaN(amountNum) || amountNum <= 0) {
      return c.json({ error: 'Nominal pembayaran harus lebih besar dari 0' }, 400);
    }

    const [invoice] = await db
      .select()
      .from(manualInvoices)
      .where(eq(manualInvoices.id, id))
      .limit(1);

    if (!invoice) return c.json({ error: 'Invoice manual tidak ditemukan' }, 404);

    const totalAmount = parseFloat(invoice.amount || '0');
    const currentPaid = parseFloat(invoice.paidAmount || '0');
    const remainingBalance = Math.max(0, totalAmount - currentPaid);

    if (remainingBalance <= 0) {
      return c.json({ error: 'Invoice ini sudah lunas. Tidak ada sisa tagihan.' }, 400);
    }

    const [clientRow] = invoice.clientId
      ? await db.select().from(clients).where(eq(clients.id, invoice.clientId)).limit(1)
      : [null];

    const result = await db.transaction(async (tx) => {
      let depositUsed = 0;

      if (method === 'deposit') {
        if (!invoice.clientId) {
          throw new Error('Klien tidak terhubung untuk pemotongan saldo deposit');
        }

        const depRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, invoice.clientId))
          .limit(1);

        const currentBalance = depRows.length > 0 ? parseFloat(depRows[0]!.currentBalance) : 0;
        depositUsed = Math.min(amountNum, remainingBalance);

        if (currentBalance < depositUsed) {
          throw new Error(`Saldo deposit klien tidak mencukupi (Saldo: ${currentBalance.toLocaleString()} SAR, Diperlukan: ${depositUsed.toLocaleString()} SAR)`);
        }

        const newBalance = currentBalance - depositUsed;
        const newTotalUsed = (depRows.length > 0 ? parseFloat(depRows[0]!.totalUsed) : 0) + depositUsed;

        await tx
          .update(clientDeposits)
          .set({
            currentBalance: newBalance.toString(),
            totalUsed: newTotalUsed.toString(),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(clientDeposits.clientId, invoice.clientId));

        await tx.insert(depositTransactions).values({
          clientId: invoice.clientId,
          type: 'usage',
          amount: depositUsed.toString(),
          balanceBefore: currentBalance.toString(),
          balanceAfter: newBalance.toString(),
          currency: invoice.currency || 'SAR',
          status: 'completed',
          description: description || `Pembayaran Invoice ${invoice.number}`,
          referenceNumber: referenceNumber || `DEP-INV-${Date.now()}`,
          processedAt: new Date(),
        });
      }

      const effectivePayAmount = method === 'deposit' ? depositUsed : Math.min(amountNum, remainingBalance);
      const newPaidTotal = currentPaid + effectivePayAmount;
      const newRemaining = Math.max(0, totalAmount - newPaidTotal);
      const isPaidFull = newPaidTotal >= totalAmount;
      const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' = isPaidFull ? 'paid' : 'sent';

      const existingPayments = await tx
        .select()
        .from(manualInvoicePayments)
        .where(eq(manualInvoicePayments.manualInvoiceId, id));

      const terminNumber = existingPayments.length + 1;
      let terminLabel = `Termin #${terminNumber}`;
      if (isPaidFull && terminNumber === 1) {
        terminLabel = 'Pelunasan (Lunas Penuh)';
      } else if (isPaidFull) {
        terminLabel = `Termin #${terminNumber} (Pelunasan)`;
      } else if (terminNumber === 1) {
        terminLabel = 'Termin #1 (Uang Muka / DP)';
      }

      const receiptNumber = `RCP-MAN-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

      const [paymentRecord] = await tx
        .insert(manualInvoicePayments)
        .values({
          manualInvoiceId: id,
          amount: effectivePayAmount.toString(),
          currency: invoice.currency || 'SAR',
          method,
          referenceNumber: referenceNumber || (method === 'deposit' ? `DEP-${Date.now()}` : `PAY-${Date.now()}`),
          paidAt: new Date(),
          status: 'completed',
          meta: {
            description: description || null,
            termin: terminNumber,
            terminLabel,
            receiptNumber,
            idrAmount: idrAmount && !isNaN(idrAmount) ? idrAmount : undefined,
            exchangeRate: exchangeRate && !isNaN(exchangeRate) ? exchangeRate : undefined,
          },
        })
        .returning();

      // Merged invoice: forward the payment to each source invoice so every booking shows the right status
      const invoiceMeta: any = invoice.meta || {};
      let allocations: PaymentAllocation[] = [];
      if (invoiceMeta.isMerged && Array.isArray(invoiceMeta.sourceInvoices) && invoiceMeta.sourceInvoices.length > 0) {
        const priorAllocations: PaymentAllocation[] = Array.isArray(invoiceMeta.paymentAllocations) ? invoiceMeta.paymentAllocations : [];
        allocations = await allocateMergedInvoicePayment(tx, {
          mergedInvoiceNumber: invoice.number,
          mergedPaymentId: paymentRecord!.id,
          sourceInvoices: invoiceMeta.sourceInvoices,
          priorAllocations,
          amount: effectivePayAmount,
          method,
          referenceNumber: paymentRecord!.referenceNumber || `PAY-${Date.now()}`,
          paidAt: paymentRecord!.paidAt,
          isMergedPaidFull: isPaidFull,
        });

        await tx
          .update(manualInvoicePayments)
          .set({ meta: { ...(paymentRecord!.meta as any), allocations } })
          .where(eq(manualInvoicePayments.id, paymentRecord!.id));
      }

      await tx
        .update(manualInvoices)
        .set({
          paidAmount: newPaidTotal.toString(),
          status: newInvoiceStatus,
          ...(allocations.length > 0 && {
            meta: {
              ...invoiceMeta,
              paymentAllocations: [
                ...(Array.isArray(invoiceMeta.paymentAllocations) ? invoiceMeta.paymentAllocations : []),
                ...allocations.map((a) => ({ ...a, paymentId: paymentRecord!.id })),
              ],
            },
          }),
          updatedAt: new Date(),
        })
        .where(eq(manualInvoices.id, id));

      return {
        allocations,
        payment: paymentRecord!,
        newPaidTotal,
        newRemaining,
        isPaidFull,
        effectivePayAmount,
        terminNumber,
        terminLabel,
        receiptNumber,
      };
    });

    let receiptRecord = null;
    if (autoGenerateReceipt) {
      try {
        const receiptNumber = result.receiptNumber;
        const newReceiptData: NewManualInvoiceReceipt = {
          manualInvoiceId: id,
          paymentId: result.payment.id,
          number: receiptNumber,
          totalAmount: totalAmount.toString(),
          paidAmount: result.effectivePayAmount.toString(),
          balanceDue: result.newRemaining.toString(),
          currency: invoice.currency || 'SAR',
          issueDate: new Date(),
          payerName: invoice.clientName,
          payerEmail: invoice.clientEmail || null,
          payerPhone: invoice.clientPhone || null,
          payerAddress: invoice.clientAddress || null,
          pdfUrl: '',
          meta: {
            termin: result.terminNumber,
            terminLabel: result.terminLabel,
            referenceNumber: result.payment.referenceNumber,
            paymentMethod: method,
            description: description || null,
            idrAmount: idrAmount && !isNaN(idrAmount) ? idrAmount : undefined,
            exchangeRate: exchangeRate && !isNaN(exchangeRate) ? exchangeRate : undefined,
          },
        };

        const pdfBuffer = await generateManualInvoiceReceiptPDF(
          newReceiptData,
          invoice,
          clientRow
        );

        const pdfUrl = await uploadToMinio(`receipts/${receiptNumber}.pdf`, pdfBuffer, 'application/pdf');
        newReceiptData.pdfUrl = pdfUrl;

        const [created] = await db.insert(manualInvoiceReceipts).values(newReceiptData).returning();
        receiptRecord = created;
      } catch (receiptErr) {
        console.error('Failed to generate receipt for manual invoice:', receiptErr);
      }
    }

    // Regenerate manual invoice PDF with updated payments & dynamic termin breakdown
    try {
      const [freshInv] = await db.select().from(manualInvoices).where(eq(manualInvoices.id, id)).limit(1);
      if (freshInv) {
        const freshPdfUrl = await generateManualInvoicePDF(freshInv);
        await db.update(manualInvoices).set({ pdfUrl: freshPdfUrl }).where(eq(manualInvoices.id, id));
      }
    } catch (pdfErr) {
      console.error('Failed to regenerate manual invoice PDF after payment:', pdfErr);
    }

    return c.json({
      success: true,
      message: 'Pembayaran invoice manual berhasil dicatat',
      data: {
        payment: result.payment,
        receipt: receiptRecord,
        allocations: result.allocations,
        summary: {
          totalAmount,
          paidAmount: result.newPaidTotal,
          remainingBalance: result.newRemaining,
          currency: invoice.currency || 'SAR',
        }
      }
    });
  } catch (error: any) {
    console.error('Error recording manual invoice payment:', error);
    return c.json({ error: error?.message || 'Gagal memproses pembayaran' }, 500);
  }
});

// DELETE /api/invoices/manual/:id/payments/:paymentId - Cancel/delete manual invoice payment
invoiceRoutes.delete('/manual/:id/payments/:paymentId', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'));
    const paymentId = parseInt(c.req.param('paymentId'));
    if (!id || !paymentId || isNaN(id) || isNaN(paymentId)) {
      return c.json({ error: 'Invalid parameters' }, 400);
    }

    const [invoice] = await db.select().from(manualInvoices).where(eq(manualInvoices.id, id)).limit(1);
    if (!invoice) return c.json({ error: 'Invoice manual tidak ditemukan' }, 404);

    const [payment] = await db.select().from(manualInvoicePayments).where(eq(manualInvoicePayments.id, paymentId)).limit(1);
    if (!payment || payment.manualInvoiceId !== id) {
      return c.json({ error: 'Data pembayaran tidak ditemukan' }, 404);
    }

    const payAmt = parseFloat(payment.amount || '0');

    await db.transaction(async (tx) => {
      // If method was deposit, refund to client
      if (payment.method === 'deposit' && invoice.clientId) {
        const depRows = await tx.select().from(clientDeposits).where(eq(clientDeposits.clientId, invoice.clientId)).limit(1);
        if (depRows.length > 0) {
          const currentBal = parseFloat(depRows[0]!.currentBalance || '0');
          const currentUsed = parseFloat(depRows[0]!.totalUsed || '0');
          const newBal = currentBal + payAmt;
          const newUsed = Math.max(0, currentUsed - payAmt);

          await tx.update(clientDeposits).set({
            currentBalance: newBal.toString(),
            totalUsed: newUsed.toString(),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          }).where(eq(clientDeposits.clientId, invoice.clientId));

          await tx.insert(depositTransactions).values({
            clientId: invoice.clientId,
            type: 'refund',
            amount: payAmt.toString(),
            balanceBefore: currentBal.toString(),
            balanceAfter: newBal.toString(),
            currency: invoice.currency || 'SAR',
            status: 'completed',
            description: `Refund pembatalan pembayaran Invoice ${invoice.number}`,
            referenceNumber: `REFUND-${Date.now()}`,
            processedAt: new Date(),
          });
        }
      }

      // Merged invoice: undo the amounts forwarded to the source bookings
      const paymentAllocations: PaymentAllocation[] = (payment.meta as any)?.allocations || [];
      if (paymentAllocations.length > 0) {
        await reverseMergedInvoicePayment(tx, { mergedPaymentId: paymentId, allocations: paymentAllocations });
      }

      // Delete linked receipts
      await tx.delete(manualInvoiceReceipts).where(eq(manualInvoiceReceipts.paymentId, paymentId));

      // Delete payment
      await tx.delete(manualInvoicePayments).where(eq(manualInvoicePayments.id, paymentId));

      // Recalculate invoice paid amount
      const remainingPayments = await tx.select().from(manualInvoicePayments).where(eq(manualInvoicePayments.manualInvoiceId, id));
      const newPaidTotal = remainingPayments.reduce((s, p) => s + (parseFloat(p.amount || '0') || 0), 0);
      const totalAmount = parseFloat(invoice.amount || '0');
      const isPaidFull = newPaidTotal >= totalAmount && totalAmount > 0;
      const newStatus = isPaidFull ? 'paid' : newPaidTotal > 0 ? 'sent' : 'draft';

      const invoiceMeta: any = invoice.meta || {};
      await tx.update(manualInvoices).set({
        paidAmount: newPaidTotal.toString(),
        status: newStatus,
        ...(Array.isArray(invoiceMeta.paymentAllocations) && {
          meta: {
            ...invoiceMeta,
            paymentAllocations: invoiceMeta.paymentAllocations.filter((a: any) => a.paymentId !== paymentId),
          },
        }),
        updatedAt: new Date(),
      }).where(eq(manualInvoices.id, id));
    });

    // Regenerate manual invoice PDF after payment deletion
    try {
      const [freshInv] = await db.select().from(manualInvoices).where(eq(manualInvoices.id, id)).limit(1);
      if (freshInv) {
        const freshPdfUrl = await generateManualInvoicePDF(freshInv);
        await db.update(manualInvoices).set({ pdfUrl: freshPdfUrl }).where(eq(manualInvoices.id, id));
      }
    } catch (pdfErr) {
      console.error('Failed to regenerate manual invoice PDF after payment deletion:', pdfErr);
    }

    return c.json({ success: true, message: 'Pembayaran berhasil dibatalkan dan dihapus' });
  } catch (error: any) {
    console.error('Error deleting manual invoice payment:', error);
    return c.json({ error: error?.message || 'Gagal menghapus pembayaran' }, 500);
  }
});

// PUT /api/invoices/manual/:id/payments/:paymentId - Edit payment nominal, kurs, or metadata
invoiceRoutes.put('/manual/:id/payments/:paymentId', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'));
    const paymentId = parseInt(c.req.param('paymentId'));
    if (!id || !paymentId || isNaN(id) || isNaN(paymentId)) {
      return c.json({ error: 'Invalid parameters' }, 400);
    }

    const [invoice] = await db.select().from(manualInvoices).where(eq(manualInvoices.id, id)).limit(1);
    if (!invoice) return c.json({ error: 'Invoice manual tidak ditemukan' }, 404);

    const [payment] = await db.select().from(manualInvoicePayments).where(eq(manualInvoicePayments.id, paymentId)).limit(1);
    if (!payment || payment.manualInvoiceId !== id) {
      return c.json({ error: 'Data pembayaran tidak ditemukan' }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const newAmountNum = body?.amount !== undefined ? parseFloat(body.amount) : undefined;
    const newMethod = body?.method;
    const newRef = body?.referenceNumber;
    const newDesc = body?.description;
    const newPaidAt = body?.paidAt ? new Date(body.paidAt) : undefined;
    const idrAmount = body?.idrAmount !== undefined ? parseFloat(body.idrAmount) : undefined;
    const exchangeRate = body?.exchangeRate !== undefined ? parseFloat(body.exchangeRate) : undefined;

    const currentMeta = (payment.meta as any) || {};
    const updatedMeta = {
      ...currentMeta,
      description: newDesc !== undefined ? newDesc : currentMeta.description,
      idrAmount: idrAmount !== undefined && !isNaN(idrAmount) ? idrAmount : currentMeta.idrAmount,
      exchangeRate: exchangeRate !== undefined && !isNaN(exchangeRate) ? exchangeRate : currentMeta.exchangeRate,
    };

    const updateData: any = {
      meta: updatedMeta,
      updatedAt: new Date(),
    };
    if (newAmountNum !== undefined && !isNaN(newAmountNum) && newAmountNum > 0) {
      updateData.amount = newAmountNum.toString();
    }
    if (newMethod) updateData.method = newMethod;
    if (newRef !== undefined) updateData.referenceNumber = newRef;
    if (newPaidAt) updateData.paidAt = newPaidAt;

    await db.update(manualInvoicePayments).set(updateData).where(eq(manualInvoicePayments.id, paymentId));

    // Merged invoice: a changed nominal must be re-forwarded to the source bookings
    const previousAllocations: PaymentAllocation[] = currentMeta.allocations || [];
    if (updateData.amount && parseFloat(updateData.amount) !== parseFloat(payment.amount) && previousAllocations.length > 0) {
      const invoiceMeta: any = invoice.meta || {};
      const otherAllocations: PaymentAllocation[] = (invoiceMeta.paymentAllocations || []).filter((a: any) => a.paymentId !== paymentId);
      const currentAllPayments = await db.select().from(manualInvoicePayments).where(eq(manualInvoicePayments.manualInvoiceId, id));
      const editedPaidTotal = currentAllPayments.reduce((s, p) => s + (parseFloat(p.amount || '0') || 0), 0);
      const editedInvoiceTotal = parseFloat(invoice.amount || '0');
      const isMergedPaidFull = editedPaidTotal >= editedInvoiceTotal && editedInvoiceTotal > 0;

      await db.transaction(async (tx) => {
        await reverseMergedInvoicePayment(tx, { mergedPaymentId: paymentId, allocations: previousAllocations });
        const allocations = await allocateMergedInvoicePayment(tx, {
          mergedInvoiceNumber: invoice.number,
          mergedPaymentId: paymentId,
          sourceInvoices: invoiceMeta.sourceInvoices || [],
          priorAllocations: otherAllocations,
          amount: parseFloat(updateData.amount),
          method: updateData.method || payment.method || 'bank_transfer',
          referenceNumber: updateData.referenceNumber ?? payment.referenceNumber ?? `PAY-${Date.now()}`,
          paidAt: updateData.paidAt || payment.paidAt,
          isMergedPaidFull,
        });

        await tx.update(manualInvoicePayments)
          .set({ meta: { ...updatedMeta, allocations } })
          .where(eq(manualInvoicePayments.id, paymentId));
        await tx.update(manualInvoices)
          .set({
            meta: {
              ...invoiceMeta,
              paymentAllocations: [...otherAllocations, ...allocations.map((a) => ({ ...a, paymentId }))],
            },
          })
          .where(eq(manualInvoices.id, id));
      });
    }

    // Recalculate invoice total paid
    const allPayments = await db.select().from(manualInvoicePayments).where(eq(manualInvoicePayments.manualInvoiceId, id));
    const newPaidTotal = allPayments.reduce((s, p) => s + (parseFloat(p.amount || '0') || 0), 0);
    const totalAmount = parseFloat(invoice.amount || '0');
    const isPaidFull = newPaidTotal >= totalAmount && totalAmount > 0;
    const newStatus = isPaidFull ? 'paid' : newPaidTotal > 0 ? 'sent' : 'draft';

    await db.update(manualInvoices).set({
      paidAmount: newPaidTotal.toString(),
      status: newStatus,
      updatedAt: new Date(),
    }).where(eq(manualInvoices.id, id));

    // Also update linked receipt if exists
    const [linkedReceipt] = await db.select().from(manualInvoiceReceipts).where(eq(manualInvoiceReceipts.paymentId, paymentId)).limit(1);
    if (linkedReceipt) {
      const receiptMeta = (linkedReceipt.meta as any) || {};
      const updatedReceiptMeta = {
        ...receiptMeta,
        idrAmount: updatedMeta.idrAmount,
        exchangeRate: updatedMeta.exchangeRate,
        referenceNumber: newRef !== undefined ? newRef : receiptMeta.referenceNumber,
      };
      await db.update(manualInvoiceReceipts).set({
        paidAmount: updateData.amount || linkedReceipt.paidAmount,
        meta: updatedReceiptMeta,
        updatedAt: new Date(),
      }).where(eq(manualInvoiceReceipts.id, linkedReceipt.id));

      // Regenerate receipt PDF
      try {
        const [freshReceipt] = await db.select().from(manualInvoiceReceipts).where(eq(manualInvoiceReceipts.id, linkedReceipt.id)).limit(1);
        if (freshReceipt) {
          const pdfBuffer = await generateManualInvoiceReceiptPDF(freshReceipt, invoice);
          const pdfUrl = await uploadToMinio(`receipts/${freshReceipt.number}.pdf`, pdfBuffer, 'application/pdf');
          await db.update(manualInvoiceReceipts).set({ pdfUrl }).where(eq(manualInvoiceReceipts.id, freshReceipt.id));
        }
      } catch (err) {
        console.warn('Could not regenerate receipt PDF on payment edit:', err);
      }
    }

    // Regenerate invoice PDF
    try {
      const [freshInv] = await db.select().from(manualInvoices).where(eq(manualInvoices.id, id)).limit(1);
      if (freshInv) {
        const pdfUrl = await generateManualInvoicePDF(freshInv);
        await db.update(manualInvoices).set({ pdfUrl }).where(eq(manualInvoices.id, id));
      }
    } catch (err) {
      console.warn('Could not regenerate invoice PDF on payment edit:', err);
    }

    return c.json({
      success: true,
      message: 'Data pembayaran & kurs berhasil diperbarui',
      paymentId,
    });
  } catch (error: any) {
    console.error('Error updating manual invoice payment:', error);
    return c.json({ error: error?.message || 'Gagal memperbarui pembayaran' }, 500);
  }
});

// POST /api/invoices/:bookingId/generate - Generate invoice for booking
invoiceRoutes.post('/:bookingId/generate', requireAdminOrFinance, async (c) => {
  try {
    const bookingId = parseInt(c.req.param('bookingId'));

    if (!bookingId || isNaN(bookingId)) {
      return c.json({ error: 'Invalid booking ID' }, 400);
    }

    // Get invoiceDate and required dueDate from request body
    const body = await c.req.json().catch(() => ({}));

    // Validate required dueDate
    if (!body.dueDate) {
      return c.json({ error: 'dueDate is required' }, 400);
    }

    const customInvoiceDate = body.invoiceDate ? new Date(body.invoiceDate) : new Date();
    const customDueDate = new Date(body.dueDate);
    const forceRegenerate = body.forceRegenerate === true;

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
        mealPlan: bookings.mealPlan,
        totalAmount: bookings.totalAmount,
        paymentStatus: bookings.paymentStatus,
        bookingStatus: bookings.bookingStatus,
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

    // Check if invoice already exists for this booking
    const existingInvoice = await db
      .select()
      .from(invoices)
      .where(eq(invoices.bookingId, bookingId))
      .limit(1);

    // Always delete existing invoice if it exists (auto-replace behavior)
    if (existingInvoice.length > 0 && existingInvoice[0]) {
      await db
        .delete(invoices)
        .where(eq(invoices.id, existingInvoice[0].id));

      console.log(`Replacing existing invoice for booking ${bookingId}, deleted invoice ${existingInvoice[0].number}`);
    }

    // Get booking items with pricing periods
    const items = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId));

    console.log('Raw booking items from database (POST):', items.map(item => ({
      id: item.id,
      roomType: item.roomType,
      roomCount: item.roomCount,
      unitPrice: item.unitPrice,
      hasPricingPeriods: item.hasPricingPeriods,
      unitPriceType: typeof item.unitPrice
    })));

    // Fetch extra service items (e.g., visa umrah, transportation)
    const extraServiceItems = await db
      .select()
      .from(bookingServiceItems)
      .where(eq(bookingServiceItems.bookingId, bookingId));

    // Calculate extra service items total
    const extraTotal = (extraServiceItems || []).reduce((sum, s) => {
      const sub = Number((s as any).subtotal ?? 0);
      return sum + (isNaN(sub) ? 0 : sub);
    }, 0);

    // Get pricing periods for items that have them
    const itemsWithPricingPeriods = await Promise.all(
      items.map(async (item) => {
        if (item.hasPricingPeriods) {
          const pricingPeriods = await db
            .select()
            .from(bookingItemPricingPeriods)
            .where(eq(bookingItemPricingPeriods.bookingItemId, item.id));

          console.log(`Pricing periods for item ${item.id} (POST):`, pricingPeriods);

          return {
            ...item,
            pricingPeriods
          };
        }
        console.log(`Item ${item.id} has no pricing periods (POST), returning as-is`);
        return item;
      })
    );

    console.log('Final items with pricing periods (POST):', itemsWithPricingPeriods.map(item => ({
      id: item.id,
      roomType: item.roomType,
      unitPrice: item.unitPrice,
      hasPricingPeriods: item.hasPricingPeriods,
      pricingPeriodsCount: (item as any).pricingPeriods ? (item as any).pricingPeriods.length : 0
    })));

    const bookingData = booking[0]!;

    // Generate invoice number
    const invoiceNumber = generateInvoiceNumber();

    // Calculate dates
    const issueDate = customInvoiceDate;
    const dueDate = customDueDate;

    // Save invoice to database FIRST with null pdfUrl
    const newInvoice: NewInvoice = {
      number: invoiceNumber,
      bookingId: bookingId,
      amount: ((Number(bookingData.totalAmount) || 0) + extraTotal).toFixed(2),
      currency: 'SAR',
      issueDate: issueDate,
      dueDate: dueDate,
      status: 'draft',
      pdfUrl: null,
    };

    const [insertedInvoice] = await db
      .insert(invoices)
      .values(newInvoice)
      .returning();

    // Now attempt to generate PDF
    try {
      // Create invoice object for PDF generation
      const invoiceForPDF = {
        id: insertedInvoice!.id,
        number: invoiceNumber,
        bookingId: bookingId,
        amount: (Number(bookingData.totalAmount) || 0) + extraTotal,
        currency: 'SAR',
        issueDate: customInvoiceDate,
        dueDate: customDueDate,
        status: 'draft' as const,
        pdfUrl: null,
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
        mealPlan: bookingData.mealPlan,
        meta: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Generate PDF
      const pdfBuffer = await generateInvoicePDF(
        invoiceForPDF,
        bookingForPDF,
        {
          id: bookingData.clientId!,
          name: bookingData.clientName!,
          email: bookingData.clientEmail!,
          phone: bookingData.clientPhone,
          createdAt: new Date(),
        },
        itemsWithPricingPeriods,
        customDueDate,
        customInvoiceDate,
        extraServiceItems
      );

      // Upload to MinIO
      const pdfUrl = await uploadToMinio(
        `invoices/${invoiceNumber}.pdf`,
        pdfBuffer,
        'application/pdf'
      );

      // Update the invoice in database with PDF URL
      await db.update(invoices).set({ pdfUrl }).where(eq(invoices.id, insertedInvoice!.id));
      insertedInvoice!.pdfUrl = pdfUrl;
    } catch (pdfError) {
      console.error('Failed to generate/upload PDF, but invoice was created in DB:', pdfError);
      // Proceed returning the insertedInvoice with null pdfUrl
    }

    // Optional client invoice notification
    const invoiceChannels: ('email' | 'whatsapp')[] = [];
    if (body.sendEmail) invoiceChannels.push('email');
    if (body.sendWhatsApp) invoiceChannels.push('whatsapp');

    if (invoiceChannels.length > 0) {
      notificationService.sendInvoice({
        bookingId: bookingData.id,
        clientId: bookingData.clientId || undefined,
        invoiceNumber,
        recipientName: bookingData.clientName || 'Pelanggan Musafirin',
        recipientEmail: bookingData.clientEmail || undefined,
        recipientPhone: bookingData.clientPhone || undefined,
        totalAmount: (Number(bookingData.totalAmount) || 0) + extraTotal,
        currency: 'SAR',
        dueDate: customDueDate,
        issueDate: customInvoiceDate,
        channels: invoiceChannels,
      }).catch((err) => console.error('[NotificationService] Error sending invoice notification:', err));
    }

    return c.json({
      success: true,
      data: insertedInvoice,
      message: 'Invoice generated successfully',
      downloadUrl: `/api/invoices/by-number/${invoiceNumber}`
    }, 201);
  } catch (error) {
    console.error('Error generating invoice:', error);
    return c.json({ error: 'Failed to generate invoice' }, 500);
  }
});

// GET /api/invoices/by-number/:number - Serve invoice PDF (Public for client downloads)
invoiceRoutes.get('/by-number/:number', async (c) => {
  try {
    const invoiceNumber = c.req.param('number');
    const force = c.req.query('force') === 'true';

    if (!invoiceNumber) {
      return c.json({ error: 'Invoice number is required' }, 400);
    }

    let pdfUrl: string | null = null;

    if (invoiceNumber.startsWith('TI-')) {
      const invoice = await db.select().from(transportationInvoices).where(eq(transportationInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
    } else if (invoiceNumber.startsWith('SO-INV-') || invoiceNumber.startsWith('SOI-')) {
      const invoice = await db.select().from(serviceOrderInvoices).where(eq(serviceOrderInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
      const fn = pdfUrl ? pdfUrl.split('/').slice(-2).join('/') : '';
      const exists = fn ? await checkFileExistsInMinio(fn) : false;
      if (!exists || force) {
        const inv = invoice[0]!;
        const [order] = await db.select().from(serviceOrders).where(eq(serviceOrders.id, inv.serviceOrderId)).limit(1);
        const [client] = order?.clientId ? await db.select().from(clients).where(eq(clients.id, order.clientId)).limit(1) : [null];
        if (order) {
          const { generateServiceOrderInvoicePDF } = await import('../utils/pdf');
          const pdfBuffer = await generateServiceOrderInvoicePDF(inv, order, client || {}, inv.dueDate || new Date(), inv.issueDate);
          pdfUrl = await uploadToMinio(`service-order-invoices/${invoiceNumber}.pdf`, pdfBuffer, 'application/pdf');
          await db.update(serviceOrderInvoices).set({ pdfUrl, updatedAt: new Date() }).where(eq(serviceOrderInvoices.id, inv.id));
        }
      }
    } else if (invoiceNumber.startsWith('LA-INV-')) {
      const invoice = await db.select().from(customLaInvoices).where(eq(customLaInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
    } else if (invoiceNumber.startsWith('MBI-')) {
      const invoice = await db.select().from(muthowifInvoices).where(eq(muthowifInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
    } else if (invoiceNumber.startsWith('INV-MAN-') || invoiceNumber.startsWith('INV-MRG-')) {
      const invoice = await db.select().from(manualInvoices).where(eq(manualInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
      const fn = pdfUrl ? pdfUrl.split('/').slice(-2).join('/') : '';
      const exists = fn ? await checkFileExistsInMinio(fn) : false;
      if (!exists || !pdfUrl) {
        try {
          pdfUrl = await generateManualInvoicePDF(invoice[0]!);
          await db.update(manualInvoices).set({ pdfUrl }).where(eq(manualInvoices.id, invoice[0]!.id));
        } catch (e) {
          console.error('Failed to regenerate manual invoice PDF:', e);
        }
      }
    } else if (invoiceNumber.startsWith('INV-AR-')) {
      const invoice = await db.select().from(agentRequestInvoices).where(eq(agentRequestInvoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
    } else {
      const invoice = await db.select().from(invoices).where(eq(invoices.number, invoiceNumber)).limit(1);
      if (invoice.length === 0) return c.json({ error: 'Invoice not found' }, 404);
      pdfUrl = invoice[0]!.pdfUrl;
      const fn = pdfUrl ? pdfUrl.split('/').slice(-2).join('/') : '';
      const exists = fn ? await checkFileExistsInMinio(fn) : false;
      if (!exists) {
        const inv = invoice[0]!;
        const [booking] = await db.select().from(bookings).where(eq(bookings.id, inv.bookingId)).limit(1);
        const [client] = booking?.clientId ? await db.select().from(clients).where(eq(clients.id, booking.clientId)).limit(1) : [null];
        const items = await db.select().from(bookingItems).where(eq(bookingItems.bookingId, inv.bookingId));
        const extraServiceItems = await db.select().from(bookingServiceItems).where(eq(bookingServiceItems.bookingId, inv.bookingId));
        if (booking && client) {
          try {
            const pdfBuffer = await generateInvoicePDF(
              inv,
              booking,
              client,
              items,
              inv.dueDate || new Date(),
              inv.issueDate || new Date(),
              extraServiceItems
            );
            pdfUrl = await uploadToMinio(`invoices/${invoiceNumber}.pdf`, pdfBuffer, 'application/pdf');
            await db.update(invoices).set({ pdfUrl }).where(eq(invoices.id, inv.id));
          } catch (e) {
            console.error('Failed to regenerate hotel invoice PDF:', e);
          }
        }
      }
    }

    if (!pdfUrl) {
      return c.json({ error: 'PDF not available for this invoice' }, 404);
    }

    const urlParts = pdfUrl.split('/');
    const fileName = urlParts.slice(-2).join('/');

    const { getFileStreamFromMinio } = await import('../utils/pdf');
    const fileStream = await getFileStreamFromMinio(fileName);

    const chunks: Buffer[] = [];
    for await (const chunk of fileStream) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const pdfBuffer = Buffer.concat(chunks);

    const isView = c.req.query('view') === 'true';
    c.header('Content-Type', 'application/pdf');
    c.header('Content-Disposition', `${isView ? 'inline' : 'attachment'}; filename="${invoiceNumber}.pdf"`);
    c.header('Content-Length', pdfBuffer.length.toString());

    return c.body(pdfBuffer);
  } catch (error) {
    console.error('Error serving invoice PDF:', error);
    return c.json({ error: 'Failed to serve invoice PDF' }, 500);
  }
});

/**
 * GET /api/invoices/:id - Get invoice by ID with booking/client details
 */
invoiceRoutes.get('/:id', requireAdminOrFinance, async (c) => {
  try {
    const invoiceId = parseInt(c.req.param('id'));
    if (!invoiceId || isNaN(invoiceId)) {
      return c.json({ error: 'Invalid invoice ID' }, 400);
    }

    const result = await db
      .select({
        id: invoices.id,
        number: invoices.number,
        bookingId: invoices.bookingId,
        amount: invoices.amount,
        currency: invoices.currency,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        status: invoices.status,
        pdfUrl: invoices.pdfUrl,
        bookingCode: bookings.code,
        clientName: clients.name,
        clientEmail: clients.email,
        hotelName: bookings.hotelName,
        city: bookings.city,
        bookingPaymentStatus: bookings.paymentStatus,
        bookingMeta: bookings.meta,
      })
      .from(invoices)
      .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
      .leftJoin(clients, eq(bookings.clientId, clients.id))
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (result.length === 0) {
      // Check in manualInvoices
      const [manualInv] = await db
        .select()
        .from(manualInvoices)
        .where(eq(manualInvoices.id, invoiceId))
        .limit(1);

      if (manualInv) {
        const payments = await db
          .select()
          .from(manualInvoicePayments)
          .where(eq(manualInvoicePayments.manualInvoiceId, manualInv.id))
          .orderBy(manualInvoicePayments.paidAt);

        const totalAmount = parseFloat(manualInv.amount || '0');
        const paidAmount = parseFloat(manualInv.paidAmount || '0');
        const remainingBalance = Math.max(0, totalAmount - paidAmount);

        return c.json({
          success: true,
          data: {
            id: manualInv.id,
            number: manualInv.number,
            bookingId: manualInv.id,
            amount: manualInv.amount,
            currency: manualInv.currency,
            issueDate: manualInv.issueDate,
            dueDate: manualInv.dueDate,
            status: manualInv.status,
            pdfUrl: manualInv.pdfUrl,
            bookingCode: 'MANUAL',
            clientName: manualInv.clientName,
            clientEmail: manualInv.clientEmail || '',
            hotelName: manualInv.title || 'Invoice Manual',
            city: 'Manual',
            bookingPaymentStatus: (paidAmount >= totalAmount && totalAmount > 0) ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid',
            bookingMeta: {
              remainingBalance,
              payments: payments.map(p => ({
                id: p.id,
                method: p.method,
                amount: parseFloat(p.amount || '0'),
                date: p.paidAt ? new Date(p.paidAt).toISOString() : new Date().toISOString(),
                status: p.status,
                reference: p.referenceNumber,
                termin: (p.meta as any)?.termin,
                terminLabel: (p.meta as any)?.terminLabel,
                description: (p.meta as any)?.description,
              })),
            },
          },
        });
      }

      return c.json({ error: 'Invoice not found' }, 404);
    }

    return c.json({
      success: true,
      data: result[0]!,
    });
  } catch (error) {
    console.error('Error fetching invoice by ID:', error);
    return c.json({ error: 'Failed to fetch invoice' }, 500);
  }
});

/**
 * POST /api/invoices/:invoiceId/pay
 * Record a payment against the invoice's booking and update invoice status.
 * Supported methods: 'bank_transfer' | 'deposit' | 'cash'
 * Behavior mirrors booking payment with invoice existence enforcement.
 */
invoiceRoutes.post('/:invoiceId/pay', requireAdminOrFinance, async (c) => {
  try {
    const invoiceId = parseInt(c.req.param('invoiceId'));
    if (!invoiceId || isNaN(invoiceId)) {
      return c.json({ error: 'Invalid invoice ID' }, 400);
    }

    const body = await c.req.json().catch(() => ({}));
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

    // Fetch invoice with linked booking/client details
    const invRows = await db
      .select({
        id: invoices.id,
        number: invoices.number,
        bookingId: invoices.bookingId,
        amount: invoices.amount,
        currency: invoices.currency,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        status: invoices.status,
        pdfUrl: invoices.pdfUrl,
        bookingCode: bookings.code,
        clientId: bookings.clientId,
        bookingPaymentStatus: bookings.paymentStatus,
        bookingMeta: bookings.meta,
      })
      .from(invoices)
      .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (invRows.length === 0 || !invRows[0]?.bookingId) {
      // Check if this is a manual invoice
      const [manualInv] = await db
        .select()
        .from(manualInvoices)
        .where(eq(manualInvoices.id, invoiceId))
        .limit(1);

      if (manualInv) {
        const totalAmount = parseFloat(manualInv.amount || '0');
        const currentPaid = parseFloat(manualInv.paidAmount || '0');
        const remainingBalance = Math.max(0, totalAmount - currentPaid);

        if (remainingBalance <= 0) {
          return c.json({ error: 'Invoice ini sudah lunas. Tidak ada sisa tagihan.' }, 400);
        }

        const [clientRow] = manualInv.clientId
          ? await db.select().from(clients).where(eq(clients.id, manualInv.clientId)).limit(1)
          : [null];

        const result = await db.transaction(async (tx) => {
          let depositUsed = 0;

          if (method === 'deposit') {
            if (!manualInv.clientId) {
              throw new Error('Klien tidak terhubung untuk pemotongan saldo deposit');
            }

            const depRows = await tx
              .select()
              .from(clientDeposits)
              .where(eq(clientDeposits.clientId, manualInv.clientId))
              .limit(1);

            const currentBalance = depRows.length > 0 ? parseFloat(depRows[0]!.currentBalance) : 0;
            depositUsed = Math.min(amountNum as number, remainingBalance);

            if (currentBalance < depositUsed) {
              throw new Error(`Saldo deposit klien tidak mencukupi (Saldo: ${currentBalance.toLocaleString()} SAR, Diperlukan: ${depositUsed.toLocaleString()} SAR)`);
            }

            const newBalance = currentBalance - depositUsed;
            const newTotalUsed = (depRows.length > 0 ? parseFloat(depRows[0]!.totalUsed) : 0) + depositUsed;

            await tx
              .update(clientDeposits)
              .set({
                currentBalance: newBalance.toString(),
                totalUsed: newTotalUsed.toString(),
                lastTransactionAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(clientDeposits.clientId, manualInv.clientId));

            await tx.insert(depositTransactions).values({
              clientId: manualInv.clientId,
              type: 'usage',
              amount: depositUsed.toString(),
              balanceBefore: currentBalance.toString(),
              balanceAfter: newBalance.toString(),
              currency: manualInv.currency || 'SAR',
              status: 'completed',
              description: description || `Pembayaran Invoice ${manualInv.number}`,
              referenceNumber: referenceNumber || `DEP-INV-${Date.now()}`,
              processedAt: new Date(),
            });
          }

          const effectivePayAmount = method === 'deposit' ? depositUsed : Math.min(amountNum as number, remainingBalance);
          const newPaidTotal = currentPaid + effectivePayAmount;
          const newRemaining = Math.max(0, totalAmount - newPaidTotal);
          const isPaidFull = newPaidTotal >= totalAmount;
          const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' = isPaidFull ? 'paid' : 'sent';

          const existingPayments = await tx
            .select()
            .from(manualInvoicePayments)
            .where(eq(manualInvoicePayments.manualInvoiceId, invoiceId));

          const terminNumber = existingPayments.length + 1;
          let terminLabel = `Termin #${terminNumber}`;
          if (isPaidFull && terminNumber === 1) {
            terminLabel = 'Pelunasan (Lunas Penuh)';
          } else if (isPaidFull) {
            terminLabel = `Termin #${terminNumber} (Pelunasan)`;
          } else if (terminNumber === 1) {
            terminLabel = 'Termin #1 (Uang Muka / DP)';
          }

          const receiptNumber = `RCP-MAN-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

          const [paymentRecord] = await tx
            .insert(manualInvoicePayments)
            .values({
              manualInvoiceId: invoiceId,
              amount: effectivePayAmount.toString(),
              currency: manualInv.currency || 'SAR',
              method,
              referenceNumber: referenceNumber || (method === 'deposit' ? `DEP-${Date.now()}` : `PAY-${Date.now()}`),
              paidAt: new Date(),
              status: 'completed',
              meta: {
                description: description || null,
                termin: terminNumber,
                terminLabel,
                receiptNumber,
              },
            })
            .returning();

          // Merged invoice: forward the payment to each source invoice so every child invoice & booking syncs automatically
          const invoiceMeta: any = manualInv.meta || {};
          let allocations: PaymentAllocation[] = [];
          if (invoiceMeta.isMerged && Array.isArray(invoiceMeta.sourceInvoices) && invoiceMeta.sourceInvoices.length > 0) {
            const priorAllocations: PaymentAllocation[] = Array.isArray(invoiceMeta.paymentAllocations) ? invoiceMeta.paymentAllocations : [];
            allocations = await allocateMergedInvoicePayment(tx, {
              mergedInvoiceNumber: manualInv.number,
              mergedPaymentId: paymentRecord!.id,
              sourceInvoices: invoiceMeta.sourceInvoices,
              priorAllocations,
              amount: effectivePayAmount,
              method,
              referenceNumber: paymentRecord!.referenceNumber || `PAY-${Date.now()}`,
              paidAt: paymentRecord!.paidAt,
              isMergedPaidFull: isPaidFull,
            });

            await tx
              .update(manualInvoicePayments)
              .set({ meta: { ...(paymentRecord!.meta as any), allocations } })
              .where(eq(manualInvoicePayments.id, paymentRecord!.id));
          }

          await tx
            .update(manualInvoices)
            .set({
              paidAmount: newPaidTotal.toString(),
              status: newInvoiceStatus,
              ...(allocations.length > 0 && {
                meta: {
                  ...invoiceMeta,
                  paymentAllocations: [
                    ...(Array.isArray(invoiceMeta.paymentAllocations) ? invoiceMeta.paymentAllocations : []),
                    ...allocations.map((a) => ({ ...a, paymentId: paymentRecord!.id })),
                  ],
                },
              }),
              updatedAt: new Date(),
            })
            .where(eq(manualInvoices.id, invoiceId));

          return {
            allocations,
            payment: paymentRecord!,
            newPaidTotal,
            newRemaining,
            isPaidFull,
            effectivePayAmount,
            terminNumber,
            terminLabel,
            receiptNumber,
          };
        });

        if (body?.autoGenerateReceipt !== false) {
          try {
            const receiptNumber = result.receiptNumber;
            const newReceiptData: NewManualInvoiceReceipt = {
              manualInvoiceId: invoiceId,
              paymentId: result.payment.id,
              number: receiptNumber,
              totalAmount: totalAmount.toString(),
              paidAmount: result.effectivePayAmount.toString(),
              balanceDue: result.newRemaining.toString(),
              currency: manualInv.currency || 'SAR',
              issueDate: new Date(),
              payerName: manualInv.clientName,
              payerEmail: manualInv.clientEmail || null,
              payerPhone: manualInv.clientPhone || null,
              payerAddress: manualInv.clientAddress || null,
              pdfUrl: '',
              meta: {
                termin: result.terminNumber,
                terminLabel: result.terminLabel,
                referenceNumber: result.payment.referenceNumber,
                paymentMethod: method,
                description: description || null,
              },
            };

            const pdfBuffer = await generateManualInvoiceReceiptPDF(
              newReceiptData,
              manualInv,
              clientRow
            );

            const pdfUrl = await uploadToMinio(`receipts/${receiptNumber}.pdf`, pdfBuffer, 'application/pdf');
            newReceiptData.pdfUrl = pdfUrl;

            await db.insert(manualInvoiceReceipts).values(newReceiptData);
          } catch (receiptErr) {
            console.error('Failed to generate receipt for manual invoice in pay endpoint:', receiptErr);
          }
        }

        // Optional payment confirmation notification
        const manualPayChannels: ('email' | 'whatsapp')[] = [];
        if (body?.sendEmail) manualPayChannels.push('email');
        if (body?.sendWhatsApp) manualPayChannels.push('whatsapp');

        if (manualPayChannels.length > 0) {
          notificationService.sendPaymentConfirmation({
            orderCode: manualInv.number,
            orderTitle: manualInv.title || 'Invoice Manual',
            paymentId: result.payment.referenceNumber ?? undefined,
            amount: result.effectivePayAmount,
            currency: manualInv.currency || 'SAR',
            method,
            terminLabel: result.terminLabel,
            remainingBalance: result.newRemaining,
            recipientName: manualInv.clientName || 'Pelanggan Musafirin',
            recipientEmail: manualInv.clientEmail || undefined,
            recipientPhone: manualInv.clientPhone || undefined,
            paymentStatus: result.isPaidFull ? 'paid' : 'partial',
            channels: manualPayChannels,
          }).catch((err) => console.error('[NotificationService] Error in manual invoice payment confirmation:', err));
        }

        const allPayments = await db
          .select()
          .from(manualInvoicePayments)
          .where(eq(manualInvoicePayments.manualInvoiceId, invoiceId))
          .orderBy(manualInvoicePayments.paidAt);

        return c.json({
          success: true,
          data: {
            id: manualInv.id,
            number: manualInv.number,
            bookingId: manualInv.id,
            amount: manualInv.amount,
            currency: manualInv.currency,
            issueDate: manualInv.issueDate,
            dueDate: manualInv.dueDate,
            status: result.isPaidFull ? 'paid' : 'sent',
            pdfUrl: manualInv.pdfUrl,
            bookingCode: 'MANUAL',
            clientName: manualInv.clientName,
            clientEmail: manualInv.clientEmail || '',
            hotelName: manualInv.title || 'Invoice Manual',
            city: 'Manual',
            bookingPaymentStatus: result.isPaidFull ? 'paid' : 'partial',
            bookingMeta: {
              remainingBalance: result.newRemaining,
              payments: allPayments.map(p => ({
                id: p.id,
                method: p.method,
                amount: parseFloat(p.amount || '0'),
                date: p.paidAt ? new Date(p.paidAt).toISOString() : new Date().toISOString(),
                status: p.status,
                reference: p.referenceNumber,
                termin: (p.meta as any)?.termin,
                terminLabel: (p.meta as any)?.terminLabel,
                description: (p.meta as any)?.description,
              })),
            },
          },
        });
      }

      return c.json({ error: 'Invoice not found or not linked to a booking' }, 404);
    }

    const invoiceRow = invRows[0]!;
    const bookingId = invoiceRow.bookingId!;
    const clientId = invoiceRow.clientId!;
    const totalAmountNum = parseFloat(invoiceRow.amount as any);
    const meta: any = invoiceRow.bookingMeta || {};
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
      return c.json({ error: 'Invoice is already fully paid. No remaining balance.' }, 400);
    }

    const nowIso = new Date().toISOString();

    const updated = await db.transaction(async (tx) => {
      let newRemaining = remainingBalance;
      let newPaymentStatus: 'unpaid' | 'partial' | 'paid' | 'overdue' = invoiceRow.bookingPaymentStatus || 'unpaid';
      let paidThisTxn = 0;

      if (method === 'deposit') {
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
          description: description || `Payment for booking ${invoiceRow.bookingCode}`,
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

        newPaymentStatus = newRemaining === 0 ? 'paid' : payAmt > 0 ? 'partial' : (invoiceRow.bookingPaymentStatus || 'unpaid');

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
            description: description || `Surplus from booking ${invoiceRow.bookingCode} via ${method}`,
            bookingId: bookingId,
            referenceNumber: referenceNumber || `DEP-CREDIT-${Date.now()}`,
            processedAt: new Date(),
          };
          await tx.insert(depositTransactions).values(depositTx);
        }
      }

      // Record payment in invoice_payments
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
        invoiceId,
        amount: paidThisTxn.toString(),
        currency: String(invoiceRow.currency || 'SAR'),
        method,
        referenceNumber: referenceNumber || undefined,
        paidAt: new Date(nowIso),
        status: 'completed',
        meta: { 
          description: description || null, 
          bookingCode: invoiceRow.bookingCode,
          termin: currentTerminNumber,
          terminLabel: currentTerminLabel,
        } as any,
      };
      await tx.insert(invoicePayments).values(paymentRecord);

      // Update invoice status based on booking payment status and due date
      const now = new Date();
      const isOverdue = (newRemaining > 0) && (invoiceRow.dueDate ? new Date(invoiceRow.dueDate as any) < now : false);
      const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' =
        newPaymentStatus === 'paid' ? 'paid' : isOverdue ? 'overdue' : 'sent';

      await tx
        .update(invoices)
        .set({ status: newInvoiceStatus })
        .where(eq(invoices.id, invoiceId));

      // Auto-generate receipt for this payment
      try {
        await new ReceiptService().generateReceiptForInvoicePayment(invoiceId, {
          amount: paidThisTxn,
          method,
          referenceNumber,
          paidAt: new Date(nowIso),
          description,
          termin: currentTerminNumber,
          terminLabel: currentTerminLabel,
        });
      } catch (receiptError) {
        console.error(`Failed to generate receipt for payment of invoice ${invoiceId}:`, receiptError);
      }

      // Return updated invoice detail (same shape as GET /api/invoices/:id)
      const detail = await tx
        .select({
          id: invoices.id,
          number: invoices.number,
          bookingId: invoices.bookingId,
          amount: invoices.amount,
          currency: invoices.currency,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          status: invoices.status,
          pdfUrl: invoices.pdfUrl,
          bookingCode: bookings.code,
          clientName: clients.name,
          clientEmail: clients.email,
          hotelName: bookings.hotelName,
          city: bookings.city,
          bookingPaymentStatus: bookings.paymentStatus,
          bookingMeta: bookings.meta,
        })
        .from(invoices)
        .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
        .leftJoin(clients, eq(bookings.clientId, clients.id))
        .where(eq(invoices.id, invoiceId))
        .limit(1);

      return detail[0]!;
    });

    // Optional client payment confirmation notification (non-blocking)
    const payChannels: ('email' | 'whatsapp')[] = [];
    if (body?.sendEmail) payChannels.push('email');
    if (body?.sendWhatsApp) payChannels.push('whatsapp');

    if (payChannels.length > 0 && updated.bookingId) {
      const meta = (updated.bookingMeta as Record<string, any>) || {};
      notificationService.sendPaymentConfirmation({
        bookingId: updated.bookingId,
        paymentId: referenceNumber || undefined,
        method,
        remainingBalance: meta?.remainingBalance,
        channels: payChannels,
      }).catch((err) => console.error('[NotificationService] Error in payment confirmation for invoice:', err));
    }

    return c.json({
      success: true,
      data: updated,
      message: 'Payment recorded successfully',
    });
  } catch (error) {
    console.error('Error recording payment for invoice:', error);
    if (error instanceof Error && error.message.startsWith('INSUFFICIENT_DEPOSIT:')) {
      const parts = error.message.split(':');
      const available = parts[1];
      const requested = parts[2];
      return c.json(
        { error: `Insufficient deposit balance. Available: ${available} SAR, Requested: ${requested} SAR` },
        400
      );
    }
    return c.json({ error: 'Failed to record payment. Please try again or contact support.' }, 500);
  }
});

// POST /api/invoices/:id/send-email - Manually send invoice email to client via Resend
invoiceRoutes.post('/:id/send-email', requireAdminOrFinance, async (c) => {
  try {
    const idParam = c.req.param('id');
    const invoiceId = parseInt(idParam, 10);
    const body = await c.req.json().catch(() => ({}));
    const invoiceNumberHint = typeof body?.invoiceNumber === 'string' ? body.invoiceNumber.trim() : '';

    let resolved: {
      bookingId?: number;
      clientId?: number;
      invoiceNumber: string;
      bookingCode?: string;
      serviceSummary?: string;
      recipientName: string;
      recipientEmail: string;
      totalAmount: number;
      currency: string;
      dueDate: Date | string;
      issueDate?: Date | string;
    } | null = null;

    if (invoiceNumberHint.startsWith('INV-MAN-') || invoiceNumberHint.startsWith('INV-MRG-')) {
      const rows = await db
        .select()
        .from(manualInvoices)
        .where(eq(manualInvoices.number, invoiceNumberHint))
        .limit(1);
      if (rows.length > 0) {
        const inv = rows[0]!;
        resolved = {
          clientId: inv.clientId || undefined,
          invoiceNumber: inv.number,
          serviceSummary: inv.title || 'Invoice Layanan Musafirin',
          recipientName: inv.clientName || 'Pelanggan',
          recipientEmail: inv.clientEmail || '',
          totalAmount: parseFloat(inv.amount || '0') || 0,
          currency: inv.currency || 'SAR',
          dueDate: inv.dueDate,
          issueDate: inv.issueDate,
        };
      }
    }

    if (!resolved && !isNaN(invoiceId)) {
      const rows = await db
        .select({
          id: invoices.id,
          number: invoices.number,
          bookingId: invoices.bookingId,
          amount: invoices.amount,
          currency: invoices.currency,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          bookingCode: bookings.code,
          hotelName: bookings.hotelName,
          city: bookings.city,
          clientId: clients.id,
          clientName: clients.name,
          clientEmail: clients.email,
        })
        .from(invoices)
        .leftJoin(bookings, eq(invoices.bookingId, bookings.id))
        .leftJoin(clients, eq(bookings.clientId, clients.id))
        .where(eq(invoices.id, invoiceId))
        .limit(1);

      if (rows.length > 0 && (!invoiceNumberHint || rows[0]!.number === invoiceNumberHint)) {
        const inv = rows[0]!;
        resolved = {
          bookingId: inv.bookingId || undefined,
          clientId: inv.clientId || undefined,
          invoiceNumber: inv.number,
          bookingCode: inv.bookingCode || undefined,
          serviceSummary: inv.hotelName ? `${inv.hotelName}${inv.city ? ` (${inv.city})` : ''}` : undefined,
          recipientName: inv.clientName || 'Pelanggan',
          recipientEmail: inv.clientEmail || '',
          totalAmount: parseFloat(inv.amount || '0') || 0,
          currency: inv.currency || 'SAR',
          dueDate: inv.dueDate,
          issueDate: inv.issueDate,
        };
      }
    }

    if (!resolved && invoiceNumberHint.startsWith('INV-SO-')) {
      const rows = await db
        .select({
          number: serviceOrderInvoices.number,
          amount: serviceOrderInvoices.amount,
          currency: serviceOrderInvoices.currency,
          issueDate: serviceOrderInvoices.issueDate,
          dueDate: serviceOrderInvoices.dueDate,
          orderNumber: serviceOrders.number,
          productType: serviceOrders.productType,
          clientId: clients.id,
          clientName: clients.name,
          clientEmail: clients.email,
        })
        .from(serviceOrderInvoices)
        .leftJoin(serviceOrders, eq(serviceOrderInvoices.serviceOrderId, serviceOrders.id))
        .leftJoin(clients, eq(serviceOrders.clientId, clients.id))
        .where(eq(serviceOrderInvoices.number, invoiceNumberHint))
        .limit(1);
      if (rows.length > 0) {
        const inv = rows[0]!;
        resolved = {
          clientId: inv.clientId || undefined,
          invoiceNumber: inv.number,
          bookingCode: inv.orderNumber || undefined,
          serviceSummary: inv.productType === 'visa_siskopatuh' ? 'Visa Umrah & SISKOPATUH' : inv.productType === 'siskopatuh' ? 'SISKOPATUH' : 'Visa Umrah',
          recipientName: inv.clientName || 'Pelanggan',
          recipientEmail: inv.clientEmail || '',
          totalAmount: parseFloat(inv.amount || '0') || 0,
          currency: inv.currency || 'USD',
          dueDate: inv.dueDate,
          issueDate: inv.issueDate,
        };
      }
    }

    if (!resolved && !isNaN(invoiceId)) {
      const manRows = await db.select().from(manualInvoices).where(eq(manualInvoices.id, invoiceId)).limit(1);
      if (manRows.length > 0) {
        const inv = manRows[0]!;
        resolved = {
          clientId: inv.clientId || undefined,
          invoiceNumber: inv.number,
          serviceSummary: inv.title || 'Invoice Layanan Musafirin',
          recipientName: inv.clientName || 'Pelanggan',
          recipientEmail: inv.clientEmail || '',
          totalAmount: parseFloat(inv.amount || '0') || 0,
          currency: inv.currency || 'SAR',
          dueDate: inv.dueDate,
          issueDate: inv.issueDate,
        };
      }
    }

    if (!resolved) {
      return c.json({ error: 'Invoice tidak ditemukan' }, 404);
    }

    const overrideEmail = typeof body?.email === 'string' && body.email.trim() ? body.email.trim() : resolved.recipientEmail;
    if (!overrideEmail || !overrideEmail.includes('@')) {
      return c.json({ error: 'Alamat email klien belum diisi atau tidak valid' }, 400);
    }

    // Optionally persist updated email to client / manual invoice record
    if (body?.updateClientEmail && overrideEmail !== resolved.recipientEmail) {
      try {
        if (resolved.clientId) {
          await db.update(clients).set({ email: overrideEmail, updatedAt: new Date() }).where(eq(clients.id, resolved.clientId));
        }
        if (resolved.invoiceNumber.startsWith('INV-MAN-') || resolved.invoiceNumber.startsWith('INV-MRG-')) {
          await db.update(manualInvoices).set({ clientEmail: overrideEmail, updatedAt: new Date() }).where(eq(manualInvoices.number, resolved.invoiceNumber));
        }
      } catch (updateErr) {
        console.warn('[Invoice SendEmail] Could not persist client email update:', updateErr);
      }
    }

    const dispatch = await notificationService.sendInvoice({
      bookingId: resolved.bookingId,
      clientId: resolved.clientId,
      invoiceNumber: resolved.invoiceNumber,
      bookingCode: resolved.bookingCode,
      serviceSummary: resolved.serviceSummary,
      recipientName: resolved.recipientName,
      recipientEmail: overrideEmail,
      totalAmount: resolved.totalAmount,
      currency: resolved.currency,
      dueDate: resolved.dueDate,
      issueDate: resolved.issueDate,
      channels: ['email'],
      forceResend: true,
    });

    const emailResult = dispatch.results.find((r) => r.channel === 'email');
    if (!emailResult || emailResult.status !== 'sent') {
      return c.json({ error: emailResult?.errorMessage || 'Gagal mengirim email invoice' }, 500);
    }

    return c.json({
      success: true,
      message: `Email invoice berhasil dikirim ke ${overrideEmail}`,
      data: emailResult,
    });
  } catch (error: any) {
    console.error('Error sending invoice email:', error);
    return c.json({ error: error?.message || 'Gagal mengirim email invoice' }, 500);
  }
});

// POST /api/invoices/backfill-status - Sync historical invoice.status with related booking payment status
invoiceRoutes.post('/backfill-status', requireAdminOrFinance, async (c) => {
  try {
    const now = new Date();

    const rows = await db
      .select({
        id: invoices.id,
        status: invoices.status,
        dueDate: invoices.dueDate,
        bookingId: invoices.bookingId,
        bookingPaymentStatus: bookings.paymentStatus,
        totalAmount: bookings.totalAmount,
        bookingMeta: bookings.meta,
      })
      .from(invoices)
      .leftJoin(bookings, eq(invoices.bookingId, bookings.id));

    let updatedCount = 0;
    const changes: Array<{ id: number; from: string; to: string }> = [];

    for (const row of rows) {
      if (!row.bookingId) continue; // skip invoices not linked to bookings

      // Derive remaining balance from booking meta
      const meta: any = row.bookingMeta || {};
      const payments: Array<{ amount: number | string }> = Array.isArray(meta.payments) ? meta.payments : [];
      const paidSoFar = payments.reduce((sum, p) => {
        const amt = typeof p.amount === 'string' ? parseFloat(p.amount as any) : (p.amount || 0);
        return sum + (isNaN(amt) ? 0 : amt);
      }, 0);
      const totalAmountNum = typeof row.totalAmount === 'string' ? parseFloat(row.totalAmount as any) : (row.totalAmount as any);
      let remainingBalance =
        typeof meta.remainingBalance === 'number'
          ? meta.remainingBalance
          : typeof meta.remainingBalance === 'string'
            ? parseFloat(meta.remainingBalance)
            : Math.max((totalAmountNum || 0) - paidSoFar, 0);

      const isOverdue = (remainingBalance > 0) && (row.dueDate ? new Date(row.dueDate as any) < now : false);
      const newInvoiceStatus: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' =
        row.bookingPaymentStatus === 'paid' ? 'paid' : isOverdue ? 'overdue' : 'sent';

      if (newInvoiceStatus !== row.status) {
        await db
          .update(invoices)
          .set({ status: newInvoiceStatus })
          .where(eq(invoices.id, row.id));
        updatedCount++;
        changes.push({ id: row.id, from: String(row.status), to: newInvoiceStatus });
      }
    }

    return c.json({
      success: true,
      data: {
        totalProcessed: rows.length,
        updatedCount,
        changes,
      },
      message: 'Historical invoice statuses have been synced with booking payment statuses',
    });
  } catch (error) {
    console.error('Error backfilling invoice statuses:', error);
    return c.json({ error: 'Failed to backfill invoice statuses' }, 500);
  }
});

export default invoiceRoutes;
