import { Hono } from 'hono';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import {
  refunds,
  clients,
  clientDeposits,
  depositTransactions,
  vendorDeposits,
  vendorDepositTransactions,
  bookings,
  invoices,
  transportationBookings,
  transportationInvoices,
  serviceOrders,
  serviceOrderInvoices,
  muthowifBookings,
  muthowifInvoices,
  customLaRequests,
  customLaInvoices,
  manualInvoices,
  type NewRefund,
} from '../db/schema';
import { requireAdminOrFinance } from '../middleware/auth';
import { nextDocumentNumber } from '../services/DocumentNumberService';

const refundRoutes = new Hono();

const VALID_DIRECTIONS = ['to_customer', 'from_vendor'] as const;
const VALID_SERVICE_TYPES = [
  'hotel',
  'transportation',
  'service_order',
  'muthowif',
  'custom_la',
  'manual_invoice',
  'other',
] as const;
const VALID_METHODS = ['deposit', 'bank_transfer', 'cash', 'vendor_credit'] as const;
const VALID_STATUSES = ['requested', 'approved', 'completed', 'rejected'] as const;
const VALID_VENDOR_STATUSES = ['not_applicable', 'pending', 'received'] as const;

// GET /api/refunds - List all refunds
refundRoutes.get('/', requireAdminOrFinance, async (c) => {
  try {
    const rows = await db
      .select({
        refund: refunds,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(refunds)
      .leftJoin(clients, eq(refunds.clientId, clients.id))
      .orderBy(desc(refunds.createdAt));

    const data = rows.map(({ refund, clientName, clientEmail, clientPhone }) => ({
      ...refund,
      clientName: clientName || null,
      clientEmail: clientEmail || null,
      clientPhone: clientPhone || null,
    }));

    return c.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching refunds:', error);
    return c.json({ error: 'Gagal memuat data refund' }, 500);
  }
});

// GET /api/refunds/references?serviceType=... - Searchable order/invoice dropdown options per service type
refundRoutes.get('/references', requireAdminOrFinance, async (c) => {
  try {
    const serviceType = String(c.req.query('serviceType') || '').trim();

    if (serviceType === 'hotel') {
      const rows = await db
        .select({
          booking: bookings,
          clientName: clients.name,
          invoiceNumber: invoices.number,
          invoiceAmount: invoices.amount,
          invoicePaidAmount: invoices.paidAmount,
          invoiceCurrency: invoices.currency,
          invoiceExchangeRate: invoices.exchangeRate,
        })
        .from(bookings)
        .leftJoin(clients, eq(bookings.clientId, clients.id))
        .leftJoin(invoices, eq(invoices.bookingId, bookings.id))
        .orderBy(desc(bookings.createdAt))
        .limit(300);

      const seen = new Set<number>();
      const data = [];
      for (const row of rows) {
        if (seen.has(row.booking.id)) continue;
        seen.add(row.booking.id);
        const meta = (row.booking.meta || {}) as Record<string, any>;
        const guestName = String(meta.guestName || meta.guest_name || row.clientName || '').trim();
        data.push({
          id: row.booking.id,
          referenceNumber: row.booking.code,
          invoiceNumber: row.invoiceNumber || null,
          label: `${row.booking.hotelName} (${row.booking.city})`,
          clientId: row.booking.clientId,
          agentName: row.clientName || null,
          guestName: guestName || null,
          vendorName: row.booking.hotelName || null,
          totalAmount:
            parseFloat(String(row.invoiceAmount ?? row.booking.totalAmount ?? 0)) || 0,
          paidAmount: parseFloat(String(row.invoicePaidAmount || 0)) || 0,
          currency: String(row.invoiceCurrency || 'SAR').toUpperCase(),
          exchangeRate: row.invoiceExchangeRate
            ? parseFloat(String(row.invoiceExchangeRate)) || null
            : null,
          createdAt: row.booking.createdAt,
        });
      }
      return c.json({ success: true, data });
    }

    if (serviceType === 'transportation') {
      const rows = await db
        .select({
          booking: transportationBookings,
          clientName: clients.name,
          invoiceNumber: transportationInvoices.number,
          invoiceAmount: transportationInvoices.amount,
          invoicePaidAmount: transportationInvoices.paidAmount,
          invoiceCurrency: transportationInvoices.currency,
        })
        .from(transportationBookings)
        .leftJoin(clients, eq(transportationBookings.clientId, clients.id))
        .leftJoin(
          transportationInvoices,
          eq(transportationInvoices.transportationBookingId, transportationBookings.id)
        )
        .orderBy(desc(transportationBookings.createdAt))
        .limit(300);

      const seen = new Set<number>();
      const data = [];
      for (const row of rows) {
        if (seen.has(row.booking.id)) continue;
        seen.add(row.booking.id);
        const meta = (row.booking.meta || {}) as Record<string, any>;
        data.push({
          id: row.booking.id,
          referenceNumber: row.booking.number,
          invoiceNumber: row.invoiceNumber || null,
          label: meta.syarikahInvoiceNumber
            ? `Transportasi · Syarikah: ${meta.syarikahInvoiceNumber}`
            : 'Transportasi',
          clientId: row.booking.clientId,
          agentName: row.clientName || null,
          guestName: row.booking.customerName || row.clientName || null,
          vendorName: null,
          totalAmount:
            parseFloat(String(row.invoiceAmount ?? row.booking.totalAmount ?? 0)) || 0,
          paidAmount: parseFloat(String(row.invoicePaidAmount || 0)) || 0,
          currency: String(row.invoiceCurrency || row.booking.currency || 'SAR').toUpperCase(),
          createdAt: row.booking.createdAt,
        });
      }
      return c.json({ success: true, data });
    }

    if (serviceType === 'service_order') {
      const rows = await db
        .select({
          order: serviceOrders,
          clientName: clients.name,
          invoiceNumber: serviceOrderInvoices.number,
          invoiceAmount: serviceOrderInvoices.amount,
          invoicePaidAmount: serviceOrderInvoices.paidAmount,
          invoiceCurrency: serviceOrderInvoices.currency,
        })
        .from(serviceOrders)
        .leftJoin(clients, eq(serviceOrders.clientId, clients.id))
        .leftJoin(serviceOrderInvoices, eq(serviceOrderInvoices.serviceOrderId, serviceOrders.id))
        .orderBy(desc(serviceOrders.createdAt))
        .limit(300);

      const seen = new Set<number>();
      const data = [];
      for (const row of rows) {
        if (seen.has(row.order.id)) continue;
        seen.add(row.order.id);
        const resolvedCurrency = String(
          row.invoiceCurrency || row.order.currency || 'SAR'
        ).toUpperCase();
        const fallbackTotal =
          resolvedCurrency === 'USD' ? row.order.totalPriceUSD : row.order.totalPriceSAR;
        data.push({
          id: row.order.id,
          referenceNumber: row.order.number,
          invoiceNumber: row.invoiceNumber || null,
          label: `${String(row.order.productType || '').toUpperCase()} (${row.order.totalPeople} pax)`,
          clientId: row.order.clientId,
          agentName: row.clientName || null,
          guestName: row.order.groupLeaderName || row.clientName || null,
          vendorName: null,
          totalAmount: parseFloat(String(row.invoiceAmount ?? fallbackTotal ?? 0)) || 0,
          paidAmount: parseFloat(String(row.invoicePaidAmount || 0)) || 0,
          currency: resolvedCurrency,
          createdAt: row.order.createdAt,
        });
      }
      return c.json({ success: true, data });
    }

    if (serviceType === 'muthowif') {
      const rows = await db
        .select({
          booking: muthowifBookings,
          clientName: clients.name,
          invoiceNumber: muthowifInvoices.number,
          invoiceAmount: muthowifInvoices.amount,
          invoicePaidAmount: muthowifInvoices.paidAmount,
          invoiceCurrency: muthowifInvoices.currency,
        })
        .from(muthowifBookings)
        .leftJoin(clients, eq(muthowifBookings.clientId, clients.id))
        .leftJoin(muthowifInvoices, eq(muthowifInvoices.muthowifBookingId, muthowifBookings.id))
        .orderBy(desc(muthowifBookings.createdAt))
        .limit(300);

      const seen = new Set<number>();
      const data = [];
      for (const row of rows) {
        if (seen.has(row.booking.id)) continue;
        seen.add(row.booking.id);
        data.push({
          id: row.booking.id,
          referenceNumber: row.booking.number,
          invoiceNumber: row.invoiceNumber || null,
          label: `${row.booking.meetingPoint} (${row.booking.totalPax} pax)`,
          clientId: row.booking.clientId,
          agentName: row.clientName || null,
          guestName: row.booking.guestName || row.clientName || null,
          vendorName: null,
          totalAmount:
            parseFloat(String(row.invoiceAmount ?? row.booking.totalAmount ?? 0)) || 0,
          paidAmount: parseFloat(String(row.invoicePaidAmount || 0)) || 0,
          currency: String(row.invoiceCurrency || row.booking.currency || 'SAR').toUpperCase(),
          createdAt: row.booking.createdAt,
        });
      }
      return c.json({ success: true, data });
    }

    if (serviceType === 'custom_la') {
      const rows = await db
        .select({
          req: customLaRequests,
          clientName: clients.name,
          invoiceNumber: customLaInvoices.number,
          invoiceAmount: customLaInvoices.amount,
          invoiceStatus: customLaInvoices.status,
          invoiceCurrency: customLaInvoices.currency,
        })
        .from(customLaRequests)
        .leftJoin(clients, eq(customLaRequests.clientId, clients.id))
        .leftJoin(customLaInvoices, eq(customLaInvoices.customLaRequestId, customLaRequests.id))
        .orderBy(desc(customLaRequests.createdAt))
        .limit(300);

      const seen = new Set<number>();
      const data = [];
      for (const row of rows) {
        if (seen.has(row.req.id)) continue;
        seen.add(row.req.id);
        const total =
          parseFloat(String(row.invoiceAmount ?? row.req.totalAmountSAR ?? 0)) || 0;
        data.push({
          id: row.req.id,
          referenceNumber: row.req.number,
          invoiceNumber: row.invoiceNumber || null,
          label: `${row.req.travelName || row.req.customerName} (${row.req.totalPax} pax)`,
          clientId: row.req.clientId,
          agentName: row.clientName || null,
          guestName: row.req.customerName || row.clientName || null,
          vendorName: null,
          totalAmount: total,
          paidAmount: row.invoiceStatus === 'paid' ? total : 0,
          currency: String(row.invoiceCurrency || 'SAR').toUpperCase(),
          createdAt: row.req.createdAt,
        });
      }
      return c.json({ success: true, data });
    }

    if (serviceType === 'manual_invoice') {
      const rows = await db
        .select({
          invoice: manualInvoices,
          clientName: clients.name,
        })
        .from(manualInvoices)
        .leftJoin(clients, eq(manualInvoices.clientId, clients.id))
        .orderBy(desc(manualInvoices.createdAt))
        .limit(300);

      const data = rows.map((row) => {
        const meta = (row.invoice.meta || {}) as Record<string, any>;
        return {
          id: row.invoice.id,
          referenceNumber: row.invoice.number,
          invoiceNumber: row.invoice.number,
          label:
            row.invoice.title ||
            (meta.isMerged ? 'Merged Invoice' : 'Manual Invoice'),
          clientId: row.invoice.clientId,
          agentName: row.clientName || row.invoice.clientName || null,
          guestName: row.invoice.clientName || row.clientName || null,
          vendorName: null,
          totalAmount: parseFloat(String(row.invoice.amount || 0)) || 0,
          paidAmount: parseFloat(String(row.invoice.paidAmount || 0)) || 0,
          currency: row.invoice.currency || 'SAR',
          createdAt: row.invoice.createdAt,
        };
      });
      return c.json({ success: true, data });
    }

    return c.json({ success: true, data: [] });
  } catch (error) {
    console.error('Error fetching refund reference options:', error);
    return c.json({ error: 'Gagal memuat daftar order/invoice' }, 500);
  }
});

// GET /api/refunds/vendor-deposits - List all vendor deposit balances with recent transactions
refundRoutes.get('/vendor-deposits', requireAdminOrFinance, async (c) => {
  try {
    const accounts = await db
      .select()
      .from(vendorDeposits)
      .orderBy(desc(vendorDeposits.updatedAt));

    const txRows = await db
      .select()
      .from(vendorDepositTransactions)
      .orderBy(desc(vendorDepositTransactions.createdAt))
      .limit(500);

    const txMap = new Map<number, typeof txRows>();
    for (const tx of txRows) {
      const list = txMap.get(tx.vendorDepositId) || [];
      list.push(tx);
      txMap.set(tx.vendorDepositId, list);
    }

    const data = accounts.map((acc) => ({
      ...acc,
      transactions: txMap.get(acc.id) || [],
    }));

    return c.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching vendor deposits:', error);
    return c.json({ error: 'Gagal memuat saldo deposit di vendor' }, 500);
  }
});

// POST /api/refunds/vendor-deposits/:id/use - Record usage of vendor deposit balance on a new order/booking
refundRoutes.post('/vendor-deposits/:id/use', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid vendor deposit ID' }, 400);
    }

    const body = await c.req.json().catch(() => ({}));
    const amount = parseFloat(String(body.amount ?? 0));
    const referenceNumber = String(body.referenceNumber || '').trim() || null;
    const description = String(body.description || '').trim();
    const currentUser = (c as any).get?.('user');
    const actor = currentUser?.name || currentUser?.email || 'Admin';

    if (isNaN(amount) || amount <= 0) {
      return c.json({ error: 'Nominal pemakaian harus lebih dari 0' }, 400);
    }
    if (!description) {
      return c.json({ error: 'Keterangan pemakaian saldo wajib diisi' }, 400);
    }

    const result = await db.transaction(async (tx) => {
      const [acc] = await tx
        .select()
        .from(vendorDeposits)
        .where(eq(vendorDeposits.id, id))
        .limit(1);
      if (!acc) return { error: 'Akun saldo vendor tidak ditemukan', status: 404 as const };

      const balanceBefore = parseFloat(String(acc.currentBalance || 0)) || 0;
      if (amount > balanceBefore + 0.001) {
        return {
          error: `Saldo di ${acc.vendorName} tidak cukup (tersedia ${balanceBefore.toFixed(2)} ${acc.currency})`,
          status: 400 as const,
        };
      }

      const balanceAfter = Math.max(0, Number((balanceBefore - amount).toFixed(2)));
      const newTotalUsed = Number(((parseFloat(String(acc.totalUsed || 0)) || 0) + amount).toFixed(2));

      const [updatedAcc] = await tx
        .update(vendorDeposits)
        .set({
          currentBalance: balanceAfter.toFixed(2),
          totalUsed: newTotalUsed.toFixed(2),
          lastTransactionAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(vendorDeposits.id, id))
        .returning();

      const [txRecord] = await tx
        .insert(vendorDepositTransactions)
        .values({
          vendorDepositId: id,
          type: 'usage',
          amount: amount.toFixed(2),
          balanceBefore: balanceBefore.toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          currency: acc.currency,
          referenceNumber,
          description,
          processedBy: actor,
        })
        .returning();

      return { data: updatedAcc, transaction: txRecord, status: 200 as const };
    });

    if ('error' in result && result.error) {
      return c.json({ error: result.error }, result.status);
    }

    return c.json({
      success: true,
      data: result.data,
      transaction: result.transaction,
      message: 'Pemakaian saldo deposit vendor berhasil dicatat',
    });
  } catch (error) {
    console.error('Error using vendor deposit:', error);
    return c.json({ error: 'Gagal mencatat pemakaian saldo vendor' }, 500);
  }
});

// GET /api/refunds/:id - Get single refund detail
refundRoutes.get('/:id', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid refund ID' }, 400);
    }

    const [row] = await db
      .select({
        refund: refunds,
        clientName: clients.name,
        clientEmail: clients.email,
        clientPhone: clients.phone,
      })
      .from(refunds)
      .leftJoin(clients, eq(refunds.clientId, clients.id))
      .where(eq(refunds.id, id))
      .limit(1);

    if (!row) {
      return c.json({ error: 'Data refund tidak ditemukan' }, 404);
    }

    return c.json({
      success: true,
      data: {
        ...row.refund,
        clientName: row.clientName || null,
        clientEmail: row.clientEmail || null,
        clientPhone: row.clientPhone || null,
      },
    });
  } catch (error) {
    console.error('Error fetching refund detail:', error);
    return c.json({ error: 'Gagal memuat detail refund' }, 500);
  }
});

// POST /api/refunds - Create new refund request
refundRoutes.post('/', requireAdminOrFinance, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const direction = VALID_DIRECTIONS.includes(body.direction) ? body.direction : 'to_customer';
    const serviceType = VALID_SERVICE_TYPES.includes(body.serviceType) ? body.serviceType : 'hotel';
    const method = VALID_METHODS.includes(body.method) ? body.method : 'bank_transfer';
    const refundType = body.refundType === 'partial' ? 'partial' : 'full';
    const vendorRefundStatus = VALID_VENDOR_STATUSES.includes(body.vendorRefundStatus)
      ? body.vendorRefundStatus
      : direction === 'from_vendor'
        ? 'pending'
        : 'not_applicable';

    const guestName = String(body.guestName || '').trim();
    const reason = String(body.reason || '').trim();
    const originalPaidAmount = Math.max(0, parseFloat(String(body.originalPaidAmount ?? 0)) || 0);
    const deductionAmount = Math.max(0, parseFloat(String(body.deductionAmount ?? 0)) || 0);
    const rawRefundAmount =
      body.refundAmount !== undefined && body.refundAmount !== ''
        ? parseFloat(String(body.refundAmount))
        : Math.max(0, originalPaidAmount - deductionAmount);

    if (!guestName && direction === 'to_customer') {
      return c.json({ error: 'Nama tamu / pemesan wajib diisi' }, 400);
    }
    if (!reason) {
      return c.json({ error: 'Alasan refund wajib diisi' }, 400);
    }
    if (isNaN(rawRefundAmount) || rawRefundAmount <= 0) {
      return c.json({ error: 'Nominal refund harus lebih dari 0' }, 400);
    }

    const currency = String(body.currency || 'SAR').toUpperCase().slice(0, 3);
    const exchangeRateNum =
      body.exchangeRate !== undefined && body.exchangeRate !== ''
        ? parseFloat(String(body.exchangeRate))
        : null;
    const idrAmountNum =
      body.idrAmount !== undefined && body.idrAmount !== ''
        ? parseFloat(String(body.idrAmount))
        : exchangeRateNum && !isNaN(exchangeRateNum)
          ? Math.round(rawRefundAmount * exchangeRateNum)
          : null;

    const vendorRefundAmountNum =
      body.vendorRefundAmount !== undefined && body.vendorRefundAmount !== ''
        ? parseFloat(String(body.vendorRefundAmount))
        : null;

    const currentUser = (c as any).get?.('user');
    const requestedBy = currentUser?.name || currentUser?.email || 'Admin';

    const number = await nextDocumentNumber('RFD');

    const newRefund: NewRefund = {
      number,
      direction,
      serviceType,
      referenceId: body.referenceId ? parseInt(String(body.referenceId), 10) || null : null,
      referenceNumber: body.referenceNumber ? String(body.referenceNumber).trim() : null,
      clientId: body.clientId ? parseInt(String(body.clientId), 10) || null : null,
      agentName: body.agentName ? String(body.agentName).trim() : null,
      guestName: guestName || String(body.vendorName || 'Vendor').trim(),
      vendorName: body.vendorName ? String(body.vendorName).trim() : null,
      refundType,
      reason,
      originalPaidAmount: originalPaidAmount.toFixed(2),
      deductionAmount: deductionAmount.toFixed(2),
      refundAmount: rawRefundAmount.toFixed(2),
      currency,
      exchangeRate: exchangeRateNum && !isNaN(exchangeRateNum) ? exchangeRateNum.toFixed(2) : null,
      idrAmount: idrAmountNum && !isNaN(idrAmountNum) ? idrAmountNum.toFixed(2) : null,
      method,
      bankName: body.bankName ? String(body.bankName).trim() : null,
      bankAccountNumber: body.bankAccountNumber ? String(body.bankAccountNumber).trim() : null,
      bankAccountName: body.bankAccountName ? String(body.bankAccountName).trim() : null,
      transferReference: body.transferReference ? String(body.transferReference).trim() : null,
      status: 'requested',
      vendorRefundStatus,
      vendorRefundAmount:
        vendorRefundAmountNum && !isNaN(vendorRefundAmountNum)
          ? vendorRefundAmountNum.toFixed(2)
          : null,
      requestedBy,
      notes: body.notes ? String(body.notes).trim() : null,
      meta: {
        history: [
          {
            status: 'requested',
            by: requestedBy,
            at: new Date().toISOString(),
            notes: reason,
          },
        ],
      },
    };

    const [created] = await db.insert(refunds).values(newRefund).returning();
    return c.json({ success: true, data: created, message: `Pengajuan refund ${number} berhasil dibuat` }, 201);
  } catch (error) {
    console.error('Error creating refund:', error);
    return c.json({ error: 'Gagal membuat pengajuan refund' }, 500);
  }
});

// PATCH /api/refunds/:id - Update refund status, transfer reference, or vendor refund status
refundRoutes.patch('/:id', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid refund ID' }, 400);
    }

    const body = await c.req.json().catch(() => ({}));
    const currentUser = (c as any).get?.('user');
    const actor = currentUser?.name || currentUser?.email || 'Admin';

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(refunds).where(eq(refunds.id, id)).limit(1);
      if (!existing) return null;

      const nextStatus =
        body.status && VALID_STATUSES.includes(body.status) ? body.status : existing.status;
      const nextVendorStatus =
        body.vendorRefundStatus && VALID_VENDOR_STATUSES.includes(body.vendorRefundStatus)
          ? body.vendorRefundStatus
          : existing.vendorRefundStatus;
      const nextMethod =
        body.method && VALID_METHODS.includes(body.method) ? body.method : existing.method;

      const currentMeta =
        existing.meta && typeof existing.meta === 'object'
          ? { ...(existing.meta as Record<string, any>) }
          : {};
      const existingHistory = Array.isArray(currentMeta.history) ? currentMeta.history : [];

      const updateFields: Record<string, any> = {
        status: nextStatus,
        vendorRefundStatus: nextVendorStatus,
        method: nextMethod,
        updatedAt: new Date(),
      };

      if (body.transferReference !== undefined) {
        updateFields.transferReference = String(body.transferReference || '').trim() || null;
      }
      if (body.bankName !== undefined) {
        updateFields.bankName = String(body.bankName || '').trim() || null;
      }
      if (body.bankAccountNumber !== undefined) {
        updateFields.bankAccountNumber = String(body.bankAccountNumber || '').trim() || null;
      }
      if (body.bankAccountName !== undefined) {
        updateFields.bankAccountName = String(body.bankAccountName || '').trim() || null;
      }
      if (body.notes !== undefined) {
        updateFields.notes = String(body.notes || '').trim() || null;
      }
      if (body.exchangeRate !== undefined && body.exchangeRate !== '') {
        const rate = parseFloat(String(body.exchangeRate));
        if (!isNaN(rate) && rate > 0) {
          updateFields.exchangeRate = rate.toFixed(2);
          if (body.idrAmount === undefined || body.idrAmount === '') {
            const rAmt = parseFloat(existing.refundAmount || '0') || 0;
            updateFields.idrAmount = Math.round(rAmt * rate).toFixed(2);
          }
        }
      }
      if (body.idrAmount !== undefined && body.idrAmount !== '') {
        const idr = parseFloat(String(body.idrAmount));
        if (!isNaN(idr) && idr >= 0) {
          updateFields.idrAmount = idr.toFixed(2);
        }
      }
      if (body.vendorRefundAmount !== undefined && body.vendorRefundAmount !== '') {
        const vAmt = parseFloat(String(body.vendorRefundAmount));
        if (!isNaN(vAmt) && vAmt >= 0) {
          updateFields.vendorRefundAmount = vAmt.toFixed(2);
        }
      }

      if (nextStatus !== existing.status) {
        updateFields.processedBy = actor;
        if (nextStatus === 'completed') {
          updateFields.refundedAt = new Date();
          if (existing.direction === 'from_vendor' && nextVendorStatus === 'pending') {
            updateFields.vendorRefundStatus = 'received';
          }
        }
        currentMeta.history = [
          {
            status: nextStatus,
            by: actor,
            at: new Date().toISOString(),
            notes: body.actionNotes || body.notes || undefined,
          },
          ...existingHistory,
        ].slice(0, 50);
      }

      // Auto-credit client deposit when an outbound deposit refund is completed (guarded against double-credit)
      if (
        nextStatus === 'completed' &&
        existing.direction === 'to_customer' &&
        nextMethod === 'deposit' &&
        existing.clientId &&
        !currentMeta.depositCredited
      ) {
        const creditAmount = parseFloat(existing.refundAmount || '0') || 0;
        if (creditAmount > 0) {
          const depRows = await tx
            .select()
            .from(clientDeposits)
            .where(eq(clientDeposits.clientId, existing.clientId))
            .limit(1);

          const balanceBefore = depRows.length > 0 ? parseFloat(depRows[0]!.currentBalance) || 0 : 0;
          const balanceAfter = balanceBefore + creditAmount;

          if (depRows.length > 0) {
            const newTotalDeposited = (parseFloat(depRows[0]!.totalDeposited) || 0) + creditAmount;
            await tx
              .update(clientDeposits)
              .set({
                currentBalance: balanceAfter.toFixed(2),
                totalDeposited: newTotalDeposited.toFixed(2),
                lastTransactionAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(clientDeposits.clientId, existing.clientId));
          } else {
            await tx.insert(clientDeposits).values({
              clientId: existing.clientId,
              currentBalance: balanceAfter.toFixed(2),
              totalDeposited: creditAmount.toFixed(2),
              totalUsed: '0.00',
              currency: existing.currency || 'SAR',
              lastTransactionAt: new Date(),
            });
          }

          await tx.insert(depositTransactions).values({
            clientId: existing.clientId,
            type: 'refund',
            amount: creditAmount.toFixed(2),
            balanceBefore: balanceBefore.toFixed(2),
            balanceAfter: balanceAfter.toFixed(2),
            currency: existing.currency || 'SAR',
            status: 'completed',
            description: `Refund ${existing.number}${existing.referenceNumber ? ` (${existing.referenceNumber})` : ''} - ${existing.reason}`,
            referenceNumber: existing.number,
            processedAt: new Date(),
          });

          currentMeta.depositCredited = true;
          currentMeta.depositCreditedAt = new Date().toISOString();
        }
      }

      // Auto-credit our Vendor Deposit Balance when a vendor refund is completed as vendor_credit (idempotent)
      if (
        nextStatus === 'completed' &&
        existing.direction === 'from_vendor' &&
        nextMethod === 'vendor_credit' &&
        existing.vendorName &&
        !currentMeta.vendorDepositCredited
      ) {
        const creditAmount = parseFloat(existing.refundAmount || '0') || 0;
        const vName = existing.vendorName.trim();
        const vCurrency = (existing.currency || 'SAR').toUpperCase();
        if (creditAmount > 0 && vName) {
          const existingAccounts = await tx
            .select()
            .from(vendorDeposits)
            .where(
              and(
                sql`LOWER(${vendorDeposits.vendorName}) = LOWER(${vName})`,
                eq(vendorDeposits.currency, vCurrency)
              )
            )
            .limit(1);

          let vendorDepositId: number;
          let balanceBefore = 0;
          let balanceAfter = creditAmount;

          if (existingAccounts.length > 0) {
            const acc = existingAccounts[0]!;
            vendorDepositId = acc.id;
            balanceBefore = parseFloat(String(acc.currentBalance || 0)) || 0;
            balanceAfter = Number((balanceBefore + creditAmount).toFixed(2));
            const newTotalCredited = Number(
              ((parseFloat(String(acc.totalCredited || 0)) || 0) + creditAmount).toFixed(2)
            );
            await tx
              .update(vendorDeposits)
              .set({
                currentBalance: balanceAfter.toFixed(2),
                totalCredited: newTotalCredited.toFixed(2),
                lastTransactionAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(vendorDeposits.id, acc.id));
          } else {
            const [createdAcc] = await tx
              .insert(vendorDeposits)
              .values({
                vendorName: vName,
                vendorType: existing.serviceType || 'supplier',
                currency: vCurrency,
                currentBalance: creditAmount.toFixed(2),
                totalCredited: creditAmount.toFixed(2),
                totalUsed: '0.00',
                lastTransactionAt: new Date(),
              })
              .returning();
            vendorDepositId = createdAcc!.id;
          }

          await tx.insert(vendorDepositTransactions).values({
            vendorDepositId,
            type: 'refund_credit',
            amount: creditAmount.toFixed(2),
            balanceBefore: balanceBefore.toFixed(2),
            balanceAfter: balanceAfter.toFixed(2),
            currency: vCurrency,
            referenceNumber: existing.number,
            description: `Refund dari ${vName}${existing.referenceNumber ? ` (${existing.referenceNumber})` : ''} - ${existing.reason}`,
            processedBy: actor,
          });

          currentMeta.vendorDepositCredited = true;
          currentMeta.vendorDepositCreditedAt = new Date().toISOString();
          currentMeta.vendorDepositId = vendorDepositId;
        }
      }

      // Auto-adjust related source invoice paidAmount & status when an outbound refund is completed (idempotent)
      if (
        nextStatus === 'completed' &&
        existing.direction === 'to_customer' &&
        !currentMeta.invoiceAdjusted
      ) {
        const deductAmt = parseFloat(existing.refundAmount || '0') || 0;
        const computeNextInvoiceStatus = (
          invAmount: number,
          newPaid: number,
          currentStatus: string
        ): 'cancelled' | 'sent' | 'partially_paid' | 'paid' => {
          if (newPaid <= 0) {
            return existing.refundType === 'full' ? 'cancelled' : 'sent';
          }
          if (newPaid < invAmount) {
            return 'partially_paid';
          }
          return (currentStatus as any) || 'paid';
        };

        if (deductAmt > 0) {
          if (existing.serviceType === 'hotel') {
            let bookingId = existing.referenceId;
            if (!bookingId && existing.referenceNumber) {
              const [bk] = await tx
                .select({ id: bookings.id })
                .from(bookings)
                .where(eq(bookings.code, existing.referenceNumber))
                .limit(1);
              bookingId = bk?.id ?? null;
            }
            if (bookingId) {
              const [inv] = await tx
                .select()
                .from(invoices)
                .where(eq(invoices.bookingId, bookingId))
                .limit(1);
              if (inv) {
                const invAmt = parseFloat(String(inv.amount || 0)) || 0;
                const prevPaid = parseFloat(String(inv.paidAmount || 0)) || 0;
                const newPaid = Math.max(0, Number((prevPaid - deductAmt).toFixed(2)));
                const nextInvStatus = computeNextInvoiceStatus(invAmt, newPaid, inv.status);
                await tx
                  .update(invoices)
                  .set({
                    paidAmount: newPaid.toFixed(2),
                    status: nextInvStatus,
                  })
                  .where(eq(invoices.id, inv.id));
                currentMeta.invoiceAdjusted = true;
                currentMeta.invoiceAdjustedAt = new Date().toISOString();
                currentMeta.adjustedInvoiceNumber = inv.number;
              }
            }
          } else if (existing.serviceType === 'transportation') {
            let tbId = existing.referenceId;
            if (!tbId && existing.referenceNumber) {
              const [tb] = await tx
                .select({ id: transportationBookings.id })
                .from(transportationBookings)
                .where(eq(transportationBookings.number, existing.referenceNumber))
                .limit(1);
              tbId = tb?.id ?? null;
            }
            if (tbId) {
              const [inv] = await tx
                .select()
                .from(transportationInvoices)
                .where(eq(transportationInvoices.transportationBookingId, tbId))
                .limit(1);
              if (inv) {
                const invAmt = parseFloat(String(inv.amount || 0)) || 0;
                const prevPaid = parseFloat(String(inv.paidAmount || 0)) || 0;
                const newPaid = Math.max(0, Number((prevPaid - deductAmt).toFixed(2)));
                const nextInvStatus = computeNextInvoiceStatus(invAmt, newPaid, inv.status);
                await tx
                  .update(transportationInvoices)
                  .set({
                    paidAmount: newPaid.toFixed(2),
                    status: nextInvStatus,
                    updatedAt: new Date(),
                  })
                  .where(eq(transportationInvoices.id, inv.id));
                currentMeta.invoiceAdjusted = true;
                currentMeta.invoiceAdjustedAt = new Date().toISOString();
                currentMeta.adjustedInvoiceNumber = inv.number;
              }
            }
          } else if (existing.serviceType === 'service_order') {
            let soId = existing.referenceId;
            if (!soId && existing.referenceNumber) {
              const [so] = await tx
                .select({ id: serviceOrders.id })
                .from(serviceOrders)
                .where(eq(serviceOrders.number, existing.referenceNumber))
                .limit(1);
              soId = so?.id ?? null;
            }
            if (soId) {
              const [inv] = await tx
                .select()
                .from(serviceOrderInvoices)
                .where(eq(serviceOrderInvoices.serviceOrderId, soId))
                .limit(1);
              if (inv) {
                const invAmt = parseFloat(String(inv.amount || 0)) || 0;
                const prevPaid = parseFloat(String(inv.paidAmount || 0)) || 0;
                const newPaid = Math.max(0, Number((prevPaid - deductAmt).toFixed(2)));
                const nextInvStatus = computeNextInvoiceStatus(invAmt, newPaid, inv.status);
                await tx
                  .update(serviceOrderInvoices)
                  .set({
                    paidAmount: newPaid.toFixed(2),
                    status: nextInvStatus,
                    updatedAt: new Date(),
                  })
                  .where(eq(serviceOrderInvoices.id, inv.id));
                currentMeta.invoiceAdjusted = true;
                currentMeta.invoiceAdjustedAt = new Date().toISOString();
                currentMeta.adjustedInvoiceNumber = inv.number;
              }
            }
          } else if (existing.serviceType === 'muthowif') {
            let mbId = existing.referenceId;
            if (!mbId && existing.referenceNumber) {
              const [mb] = await tx
                .select({ id: muthowifBookings.id })
                .from(muthowifBookings)
                .where(eq(muthowifBookings.number, existing.referenceNumber))
                .limit(1);
              mbId = mb?.id ?? null;
            }
            if (mbId) {
              const [inv] = await tx
                .select()
                .from(muthowifInvoices)
                .where(eq(muthowifInvoices.muthowifBookingId, mbId))
                .limit(1);
              if (inv) {
                const invAmt = parseFloat(String(inv.amount || 0)) || 0;
                const prevPaid = parseFloat(String(inv.paidAmount || 0)) || 0;
                const newPaid = Math.max(0, Number((prevPaid - deductAmt).toFixed(2)));
                const nextInvStatus = computeNextInvoiceStatus(invAmt, newPaid, inv.status);
                await tx
                  .update(muthowifInvoices)
                  .set({
                    paidAmount: newPaid.toFixed(2),
                    status: nextInvStatus,
                    updatedAt: new Date(),
                  })
                  .where(eq(muthowifInvoices.id, inv.id));
                currentMeta.invoiceAdjusted = true;
                currentMeta.invoiceAdjustedAt = new Date().toISOString();
                currentMeta.adjustedInvoiceNumber = inv.number;
              }
            }
          } else if (existing.serviceType === 'manual_invoice') {
            const [inv] = existing.referenceId
              ? await tx
                  .select()
                  .from(manualInvoices)
                  .where(eq(manualInvoices.id, existing.referenceId))
                  .limit(1)
              : existing.referenceNumber
                ? await tx
                    .select()
                    .from(manualInvoices)
                    .where(eq(manualInvoices.number, existing.referenceNumber))
                    .limit(1)
                : [];
            if (inv) {
              const invAmt = parseFloat(String(inv.amount || 0)) || 0;
              const prevPaid = parseFloat(String(inv.paidAmount || 0)) || 0;
              const newPaid = Math.max(0, Number((prevPaid - deductAmt).toFixed(2)));
              const nextInvStatus = computeNextInvoiceStatus(invAmt, newPaid, inv.status);
              await tx
                .update(manualInvoices)
                .set({
                  paidAmount: newPaid.toFixed(2),
                  status: nextInvStatus,
                  updatedAt: new Date(),
                })
                .where(eq(manualInvoices.id, inv.id));
              currentMeta.invoiceAdjusted = true;
              currentMeta.invoiceAdjustedAt = new Date().toISOString();
              currentMeta.adjustedInvoiceNumber = inv.number;
            }
          } else if (existing.serviceType === 'custom_la') {
            let claId = existing.referenceId;
            if (!claId && existing.referenceNumber) {
              const [cla] = await tx
                .select({ id: customLaRequests.id })
                .from(customLaRequests)
                .where(eq(customLaRequests.number, existing.referenceNumber))
                .limit(1);
              claId = cla?.id ?? null;
            }
            if (claId) {
              const [inv] = await tx
                .select()
                .from(customLaInvoices)
                .where(eq(customLaInvoices.customLaRequestId, claId))
                .limit(1);
              if (inv) {
                if (existing.refundType === 'full') {
                  await tx
                    .update(customLaInvoices)
                    .set({ status: 'cancelled', updatedAt: new Date() })
                    .where(eq(customLaInvoices.id, inv.id));
                }
                currentMeta.invoiceAdjusted = true;
                currentMeta.invoiceAdjustedAt = new Date().toISOString();
                currentMeta.adjustedInvoiceNumber = inv.number;
              }
            }
          }
        }
      }

      updateFields.meta = currentMeta;

      const [saved] = await tx
        .update(refunds)
        .set(updateFields)
        .where(eq(refunds.id, id))
        .returning();

      return saved;
    });

    if (!updated) {
      return c.json({ error: 'Data refund tidak ditemukan' }, 404);
    }

    return c.json({
      success: true,
      data: updated,
      message: 'Status refund berhasil diperbarui',
    });
  } catch (error) {
    console.error('Error updating refund:', error);
    return c.json({ error: 'Gagal memperbarui data refund' }, 500);
  }
});

// DELETE /api/refunds/:id - Delete non-completed refund
refundRoutes.delete('/:id', requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (!id || isNaN(id)) {
      return c.json({ error: 'Invalid refund ID' }, 400);
    }

    const [existing] = await db.select().from(refunds).where(eq(refunds.id, id)).limit(1);
    if (!existing) {
      return c.json({ error: 'Data refund tidak ditemukan' }, 404);
    }
    if (existing.status === 'completed') {
      return c.json({ error: 'Refund yang sudah selesai tidak dapat dihapus untuk menjaga audit.' }, 400);
    }

    await db.delete(refunds).where(eq(refunds.id, id));
    return c.json({ success: true, message: 'Pengajuan refund berhasil dihapus' });
  } catch (error) {
    console.error('Error deleting refund:', error);
    return c.json({ error: 'Gagal menghapus refund' }, 500);
  }
});

export default refundRoutes;
