import { Hono } from "hono";
import type { Context } from "hono";
import { db } from "../db";
import {
  tourBookings,
  tourPackages,
  tourPackageVehicles,
  tourInvoices,
  tourInvoicePayments,
  tourReceipts,
  clients,
  clientDeposits,
  depositTransactions,
  type TourLineItem,
} from "../db/schema";
import { eq, desc, asc, inArray } from "drizzle-orm";
import { requireAdmin, requireAdminOrFinance } from "../middleware/auth";
import { nextDocumentNumber } from "../services/DocumentNumberService";
import { notificationService } from "../services/NotificationService";
import {
  generateTourInvoicePDF,
  generateTourReceiptPDF,
  fileExistsInMinio,
  getFileStreamFromMinio,
} from "../utils/pdf";

const app = new Hono();

const VALID_STATUSES = ["pending", "confirmed", "completed", "cancelled"];
const VALID_PAYMENT_STATUSES = ["unpaid", "partial", "paid"];

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  bank_transfer: "Transfer Bank",
  deposit: "Saldo Deposit",
  cash: "Tunai",
};

const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Terkirim",
  partially_paid: "Dibayar Sebagian",
  paid: "Lunas",
  overdue: "Jatuh Tempo",
  cancelled: "Dibatalkan",
};

function getTerminLabel(terminNumber: number, isPaidFull: boolean): string {
  if (isPaidFull && terminNumber === 1) return "Pelunasan (Lunas Penuh)";
  if (isPaidFull) return `Termin #${terminNumber} (Pelunasan)`;
  if (terminNumber === 1) return "Termin #1 (Uang Muka / DP)";
  return `Termin #${terminNumber}`;
}

function formatDateId(d: Date | string | null | undefined): string {
  if (!d) return "-";
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}

function normalizeLineItems(raw: unknown): TourLineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any) => {
      const description = typeof item?.description === "string" ? item.description.trim() : "";
      const quantity = Math.max(1, Number(item?.quantity) || 1);
      const unitPrice = Math.max(0, Number(item?.unitPrice) || 0);
      const subtotal = Number((quantity * unitPrice).toFixed(2));
      return { description, quantity, unitPrice, subtotal };
    })
    .filter((i) => i.description.length > 0);
}

function buildDefaultBookingItems(booking: any): TourLineItem[] {
  const items: TourLineItem[] = [];
  const totalAmount = Number(booking.totalAmount || 0);
  const selectedAddons = Array.isArray(booking.selectedAddons) ? booking.selectedAddons : [];
  const addonsSum = selectedAddons.reduce((sum: number, a: any) => sum + (Number(a.subtotal) || 0), 0);
  const baseAmount = Math.max(0, Number((totalAmount - addonsSum).toFixed(2)));

  items.push({
    description: `${booking.tourTitleSnapshot}${booking.vehicleNameSnapshot ? ` - ${booking.vehicleNameSnapshot}` : ""} (${booking.paxCount} Pax)`,
    quantity: 1,
    unitPrice: baseAmount,
    subtotal: baseAmount,
  });

  for (const addon of selectedAddons) {
    items.push({
      description: `Add-on: ${addon.name}`,
      quantity: Math.max(1, Number(addon.quantity) || 1),
      unitPrice: Number(addon.unitPrice) || 0,
      subtotal: Number(addon.subtotal) || 0,
    });
  }

  return items;
}

async function getActiveInvoice(bookingId: number) {
  const rows = await db
    .select()
    .from(tourInvoices)
    .where(eq(tourInvoices.tourBookingId, bookingId))
    .orderBy(desc(tourInvoices.createdAt), desc(tourInvoices.id))
    .limit(1);
  return rows[0] || null;
}

async function streamPdfFromMinio(
  c: Context,
  objectKey: string,
  fileName: string,
  regenerate: () => Promise<unknown>
) {
  if (!(await fileExistsInMinio(objectKey))) {
    await regenerate();
  }
  const stream = await getFileStreamFromMinio(objectKey);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const pdfBuffer = Buffer.concat(chunks);

  const isView = c.req.query("view") === "true";
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `${isView ? "inline" : "attachment"}; filename="${fileName}"`);
  c.header("Content-Length", pdfBuffer.length.toString());
  return c.body(pdfBuffer as any);
}

// ==========================================
// PDF STREAMING ROUTES (before /:id param)
// ==========================================

// GET /api/tour-bookings/invoice/:number
app.get("/invoice/:number", requireAdminOrFinance, async (c) => {
  try {
    const number = c.req.param("number").trim();
    const invoice = await db.query.tourInvoices.findFirst({
      where: eq(tourInvoices.number, number),
      with: { booking: true },
    });
    if (!invoice || !invoice.booking) {
      return c.json({ error: "Invoice tidak ditemukan." }, 404);
    }
    const items = Array.isArray(invoice.items) && invoice.items.length > 0 ? invoice.items : buildDefaultBookingItems(invoice.booking);
    const rawPayments = await db
      .select()
      .from(tourInvoicePayments)
      .where(eq(tourInvoicePayments.invoiceId, invoice.id))
      .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));
    const formattedPayments = rawPayments.map((p, idx) => {
      const meta = (p.meta as any) || {};
      return {
        terminLabel: meta.terminLabel || `Termin #${idx + 1}`,
        date: formatDateId(p.paidAt),
        method: PAYMENT_METHOD_LABELS[p.method] || p.method,
        reference: p.referenceNumber || "",
        amount: parseFloat(p.amount) || 0,
      };
    });

    return await streamPdfFromMinio(c, `invoices/${invoice.number}.pdf`, `${invoice.number}.pdf`, () =>
      generateTourInvoicePDF({
        invoiceNo: invoice.number,
        issueDate: formatDateId(invoice.issueDate),
        dueDate: formatDateId(invoice.dueDate),
        statusLabel: INVOICE_STATUS_LABELS[invoice.status] || invoice.status,
        booking: invoice.booking,
        items,
        totalAmount: Number(invoice.amount),
        paidAmount: Number(invoice.paidAmount),
        currency: invoice.currency,
        notes: invoice.notes,
        payments: formattedPayments,
      })
    );
  } catch (error: any) {
    console.error("Failed to stream tour invoice PDF:", error);
    return c.json({ error: error?.message || "Gagal memuat PDF invoice." }, 500);
  }
});

// GET /api/tour-bookings/receipt/:number
app.get("/receipt/:number", requireAdminOrFinance, async (c) => {
  try {
    const number = c.req.param("number").trim();
    const receipt = await db.query.tourReceipts.findFirst({
      where: eq(tourReceipts.number, number),
      with: { booking: { with: { client: true } }, invoice: true },
    });
    if (!receipt || !receipt.booking) {
      return c.json({ error: "Kwitansi tidak ditemukan." }, 404);
    }
    const meta = (receipt.meta as any) || {};
    return await streamPdfFromMinio(c, `receipts/${receipt.number}.pdf`, `${receipt.number}.pdf`, () =>
      generateTourReceiptPDF({
        receiptNo: receipt.number,
        receiptDate: formatDateId(receipt.issueDate),
        booking: receipt.booking,
        invoice: receipt.invoice,
        client: receipt.booking.client,
        totalAmount: Number(receipt.totalAmount),
        paidAmount: Number(receipt.paidAmount),
        balanceDue: Number(receipt.balanceDue),
        terminNumber: meta.termin || 1,
        terminLabel: meta.terminLabel || getTerminLabel(meta.termin || 1, Number(receipt.balanceDue) <= 0),
        paymentMethod: PAYMENT_METHOD_LABELS[meta.method] || meta.method || "Transfer Bank",
        referenceNumber: meta.referenceNumber || "-",
        description: meta.description || null,
        notes: receipt.notes,
      })
    );
  } catch (error: any) {
    console.error("Failed to stream tour receipt PDF:", error);
    return c.json({ error: error?.message || "Gagal memuat PDF kwitansi." }, 500);
  }
});

// ==========================================
// CRUD & LISTING ROUTES
// ==========================================

// GET /api/tour-bookings - List all tour bookings with invoice & receipt overview
app.get("/", requireAdminOrFinance, async (c) => {
  try {
    const { type, status, paymentStatus, search } = c.req.query();

    const rows = await db.query.tourBookings.findMany({
      with: {
        tourPackage: true,
        client: true,
      },
      orderBy: [desc(tourBookings.createdAt)],
    });

    const ids = rows.map((r) => r.id);
    const [allInvoices, allReceipts] =
      ids.length > 0
        ? await Promise.all([
            db.select().from(tourInvoices).where(inArray(tourInvoices.tourBookingId, ids)).orderBy(desc(tourInvoices.createdAt)),
            db.select().from(tourReceipts).where(inArray(tourReceipts.tourBookingId, ids)),
          ])
        : [[], []];

    const enriched = rows.map((b) => {
      const latestInvoice = allInvoices.find((inv) => inv.tourBookingId === b.id && inv.status !== "cancelled") || null;
      const receiptsCount = allReceipts.filter((r) => r.tourBookingId === b.id).length;
      const paidAmount = latestInvoice ? parseFloat(latestInvoice.paidAmount || "0") : 0;
      return {
        ...b,
        invoiceNumber: latestInvoice?.number || null,
        invoiceStatus: latestInvoice?.status || null,
        paidAmount: paidAmount.toFixed(2),
        receiptsCount,
      };
    });

    const searchLower = (search || "").trim().toLowerCase();
    const filtered = enriched.filter((b) => {
      if (type && type !== "all" && b.bookingType !== type) return false;
      if (status && status !== "all" && b.status !== status) return false;
      if (paymentStatus && paymentStatus !== "all" && b.paymentStatus !== paymentStatus) return false;
      if (searchLower) {
        const hay = [
          b.number,
          b.tourTitleSnapshot,
          b.customerName,
          b.customerPhone || "",
          b.customerEmail || "",
          b.vehicleNameSnapshot || "",
          b.driverName || "",
          b.muthowifName || "",
          b.client?.name || "",
          b.invoiceNumber || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    return c.json({ success: true, data: filtered });
  } catch (error: any) {
    console.error("Failed to fetch tour bookings:", error);
    return c.json({ success: false, error: "Gagal mengambil daftar booking tour." }, 500);
  }
});

// GET /api/tour-bookings/:id - Single tour booking detail
app.get("/:id", requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) {
      return c.json({ success: false, error: "ID booking tour tidak valid." }, 400);
    }

    const booking = await db.query.tourBookings.findFirst({
      where: eq(tourBookings.id, id),
      with: {
        tourPackage: true,
        vehicleOption: true,
        client: true,
      },
    });

    if (!booking) {
      return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);
    }

    return c.json({ success: true, data: booking });
  } catch (error: any) {
    console.error("Failed to fetch tour booking detail:", error);
    return c.json({ success: false, error: "Gagal mengambil detail booking tour." }, 500);
  }
});

// POST /api/tour-bookings - Manual admin booking creation
app.post("/", requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const bookingType = body.bookingType === "custom" ? "custom" : "package";
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";

    if (!customerName || !body.tourDate) {
      return c.json(
        { success: false, error: "Nama pemesan dan tanggal tour wajib diisi." },
        400
      );
    }

    const tourDate = new Date(body.tourDate);
    if (isNaN(tourDate.getTime())) {
      return c.json({ success: false, error: "Format tanggal tour tidak valid." }, 400);
    }

    let tourTitleSnapshot =
      typeof body.tourTitleSnapshot === "string" && body.tourTitleSnapshot.trim()
        ? body.tourTitleSnapshot.trim()
        : bookingType === "custom"
          ? "Custom Tour"
          : "Paket Tour";
    let vehicleNameSnapshot =
      typeof body.vehicleNameSnapshot === "string" ? body.vehicleNameSnapshot.trim() : null;
    let tourPackageId: number | null = body.tourPackageId ? parseInt(String(body.tourPackageId), 10) : null;
    let vehicleOptionId: number | null = body.vehicleOptionId ? parseInt(String(body.vehicleOptionId), 10) : null;

    if (tourPackageId && !isNaN(tourPackageId)) {
      const pkg = await db.query.tourPackages.findFirst({ where: eq(tourPackages.id, tourPackageId) });
      if (pkg) tourTitleSnapshot = pkg.title;
    } else {
      tourPackageId = null;
    }

    if (vehicleOptionId && !isNaN(vehicleOptionId)) {
      const v = await db.query.tourPackageVehicles.findFirst({
        where: eq(tourPackageVehicles.id, vehicleOptionId),
      });
      if (v) vehicleNameSnapshot = v.vehicleName;
    } else {
      vehicleOptionId = null;
    }

    let clientId: number | null = body.clientId ? parseInt(String(body.clientId), 10) : null;
    if (!clientId && body.customerEmail) {
      const existingClient = await db.query.clients.findFirst({
        where: eq(clients.email, String(body.customerEmail).trim()),
      });
      if (existingClient) clientId = existingClient.id;
    }

    const number = await nextDocumentNumber(bookingType === "custom" ? "CTOUR" : "TOUR");
    const totalAmount = Number.isFinite(Number(body.totalAmount)) ? Number(body.totalAmount).toFixed(2) : "0.00";
    const costAmount = Number.isFinite(Number(body.costAmount)) ? Number(body.costAmount).toFixed(2) : "0.00";

    const [created] = await db
      .insert(tourBookings)
      .values({
        number,
        bookingType,
        tourPackageId,
        tourTitleSnapshot,
        clientId,
        customerName,
        customerPhone: typeof body.customerPhone === "string" ? body.customerPhone.trim() : null,
        customerEmail: typeof body.customerEmail === "string" ? body.customerEmail.trim() : null,
        userType: body.userType === "agent" ? "agent" : "direct",
        tourDate,
        pickupTime: typeof body.pickupTime === "string" ? body.pickupTime.trim() : null,
        pickupLocation: typeof body.pickupLocation === "string" ? body.pickupLocation.trim() : null,
        paxCount: Math.max(1, parseInt(String(body.paxCount || 1), 10) || 1),
        vehicleOptionId,
        vehicleNameSnapshot,
        selectedAddons: Array.isArray(body.selectedAddons) ? body.selectedAddons : [],
        customDetails: body.customDetails || null,
        totalAmount,
        costAmount,
        currency: typeof body.currency === "string" ? body.currency.toUpperCase() : "SAR",
        status: VALID_STATUSES.includes(body.status) ? body.status : "pending",
        paymentStatus: VALID_PAYMENT_STATUSES.includes(body.paymentStatus) ? body.paymentStatus : "unpaid",
        driverName: typeof body.driverName === "string" ? body.driverName.trim() : null,
        driverPhone: typeof body.driverPhone === "string" ? body.driverPhone.trim() : null,
        vehiclePlateNumber: typeof body.vehiclePlateNumber === "string" ? body.vehiclePlateNumber.trim() : null,
        muthowifName: typeof body.muthowifName === "string" ? body.muthowifName.trim() : null,
        notes: typeof body.notes === "string" ? body.notes.trim() : null,
        meta: { source: "ADMIN_MANUAL" },
      })
      .returning();

    return c.json({ success: true, data: created }, 201);
  } catch (error: any) {
    console.error("Failed to create tour booking:", error);
    return c.json({ success: false, error: error?.message || "Gagal membuat booking tour." }, 500);
  }
});

// PATCH /api/tour-bookings/:id - Update booking status, cost, driver/muthowif assignment
app.patch("/:id", requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) {
      return c.json({ success: false, error: "ID booking tour tidak valid." }, 400);
    }

    const existing = await db.query.tourBookings.findFirst({
      where: eq(tourBookings.id, id),
    });

    if (!existing) {
      return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);
    }

    const body = await c.req.json();
    const updates: Record<string, any> = { updatedAt: new Date() };

    if (body.status !== undefined) {
      if (!VALID_STATUSES.includes(body.status)) {
        return c.json({ success: false, error: "Status booking tidak valid." }, 400);
      }
      updates.status = body.status;
    }

    if (body.paymentStatus !== undefined) {
      if (!VALID_PAYMENT_STATUSES.includes(body.paymentStatus)) {
        return c.json({ success: false, error: "Status pembayaran tidak valid." }, 400);
      }
      updates.paymentStatus = body.paymentStatus;
    }

    if (body.totalAmount !== undefined && Number.isFinite(Number(body.totalAmount))) {
      updates.totalAmount = Math.max(0, Number(body.totalAmount)).toFixed(2);
    }

    if (body.costAmount !== undefined && Number.isFinite(Number(body.costAmount))) {
      updates.costAmount = Math.max(0, Number(body.costAmount)).toFixed(2);
    }

    if (body.tourDate !== undefined) {
      const parsedDate = new Date(body.tourDate);
      if (!isNaN(parsedDate.getTime())) {
        updates.tourDate = parsedDate;
      }
    }

    if (body.pickupTime !== undefined) {
      updates.pickupTime = typeof body.pickupTime === "string" ? body.pickupTime.trim() || null : null;
    }
    if (body.pickupLocation !== undefined) {
      updates.pickupLocation = typeof body.pickupLocation === "string" ? body.pickupLocation.trim() || null : null;
    }
    if (body.paxCount !== undefined) {
      const p = parseInt(String(body.paxCount), 10);
      if (!isNaN(p) && p > 0) updates.paxCount = p;
    }
    if (body.vehicleNameSnapshot !== undefined) {
      updates.vehicleNameSnapshot =
        typeof body.vehicleNameSnapshot === "string" ? body.vehicleNameSnapshot.trim() || null : null;
    }
    if (body.driverName !== undefined) {
      updates.driverName = typeof body.driverName === "string" ? body.driverName.trim() || null : null;
    }
    if (body.driverPhone !== undefined) {
      updates.driverPhone = typeof body.driverPhone === "string" ? body.driverPhone.trim() || null : null;
    }
    if (body.vehiclePlateNumber !== undefined) {
      updates.vehiclePlateNumber =
        typeof body.vehiclePlateNumber === "string" ? body.vehiclePlateNumber.trim() || null : null;
    }
    if (body.muthowifName !== undefined) {
      updates.muthowifName = typeof body.muthowifName === "string" ? body.muthowifName.trim() || null : null;
    }
    if (body.notes !== undefined) {
      updates.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
    }

    const [updated] = await db
      .update(tourBookings)
      .set(updates)
      .where(eq(tourBookings.id, id))
      .returning();

    return c.json({ success: true, data: updated });
  } catch (error: any) {
    console.error("Failed to update tour booking:", error);
    return c.json({ success: false, error: error?.message || "Gagal memperbarui booking tour." }, 500);
  }
});

// ==========================================
// BILLING FLOW: INVOICE -> PAY -> RECEIPT
// ==========================================

// GET /api/tour-bookings/:id/billing
app.get("/:id/billing", requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) return c.json({ success: false, error: "ID booking tour tidak valid." }, 400);

    const booking = await db.query.tourBookings.findFirst({
      where: eq(tourBookings.id, id),
      with: { client: true },
    });
    if (!booking) return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);

    let clientDepositBalance = "0.00";
    if (booking.clientId) {
      const dep = await db
        .select({ currentBalance: clientDeposits.currentBalance })
        .from(clientDeposits)
        .where(eq(clientDeposits.clientId, booking.clientId))
        .limit(1);
      if (dep[0]?.currentBalance) clientDepositBalance = dep[0].currentBalance;
    }

    const invoice = await getActiveInvoice(id);
    const receipts = await db
      .select()
      .from(tourReceipts)
      .where(eq(tourReceipts.tourBookingId, id))
      .orderBy(desc(tourReceipts.createdAt), desc(tourReceipts.id));

    const totalAmount = invoice ? parseFloat(invoice.amount) : parseFloat(booking.totalAmount || "0");
    const paidAmount = invoice ? parseFloat(invoice.paidAmount || "0") : 0;
    const remainingBalance = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
    const isPaidFull = paidAmount >= totalAmount && totalAmount > 0;
    const paymentStatus = isPaidFull ? "paid" : paidAmount > 0 ? "partial" : "unpaid";

    let payments: any[] = [];
    if (invoice) {
      const rawPayments = await db
        .select()
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, invoice.id))
        .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));

      payments = rawPayments.map((p, index) => {
        const meta = (p.meta as any) || {};
        const terminNumber = meta.termin || index + 1;
        const isLast = index === rawPayments.length - 1;
        const terminLabel = meta.terminLabel || getTerminLabel(terminNumber, isPaidFull && isLast);
        const matchedReceipt = receipts.find(
          (r) => r.paymentId === p.id || (meta.receiptNumber && r.number === meta.receiptNumber)
        );
        return {
          ...p,
          termin: terminNumber,
          terminLabel,
          receiptNumber: matchedReceipt?.number || null,
          receiptUrl: matchedReceipt?.pdfUrl || null,
        };
      });
      payments.reverse();
    }

    return c.json({
      success: true,
      data: {
        booking,
        client: booking.client ? { ...booking.client, depositBalance: clientDepositBalance } : null,
        invoice,
        payments,
        receipts,
        defaultItems: buildDefaultBookingItems(booking),
        summary: {
          totalAmount,
          paidAmount,
          remainingBalance,
          paymentStatus,
          currency: invoice?.currency || booking.currency || "SAR",
          clientDepositBalance: parseFloat(clientDepositBalance) || 0,
        },
      },
    });
  } catch (error: any) {
    console.error("Failed to fetch tour billing:", error);
    return c.json({ success: false, error: "Gagal mengambil data penagihan tour." }, 500);
  }
});

// POST /api/tour-bookings/:id/invoice - Generate or refresh official Invoice (TRI-...)
app.post("/:id/invoice", requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) return c.json({ success: false, error: "ID booking tour tidak valid." }, 400);

    const booking = await db.query.tourBookings.findFirst({
      where: eq(tourBookings.id, id),
      with: { client: true },
    });
    if (!booking) return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);

    const body = await c.req.json().catch(() => ({}));
    const existing = await getActiveInvoice(id);

    const normalizedItems = normalizeLineItems(body.items);
    const items =
      normalizedItems.length > 0
        ? normalizedItems
        : existing && Array.isArray(existing.items) && existing.items.length > 0
          ? existing.items
          : buildDefaultBookingItems(booking);

    const itemsSubtotal = items.reduce((sum, i) => sum + i.subtotal, 0);
    const discount = Math.max(0, Number(body.discount) || 0);
    const computedFromItems = Math.max(0, Number((itemsSubtotal - discount).toFixed(2)));

    const amountNum =
      normalizedItems.length > 0
        ? computedFromItems
        : body.amount !== undefined && Number.isFinite(Number(body.amount))
          ? Number(body.amount)
          : Number(booking.totalAmount || 0);

    if (amountNum <= 0) {
      return c.json(
        { success: false, error: "Total tagihan harus lebih besar dari 0 sebelum menerbitkan invoice." },
        400
      );
    }

    const issueDate = body.issueDate ? new Date(body.issueDate) : new Date();
    const dueDate = body.dueDate
      ? new Date(body.dueDate)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const notes = typeof body.notes === "string" ? body.notes.trim() || null : existing?.notes || null;
    const currency = booking.currency || "SAR";

    let invoice;
    if (existing) {
      const paid = parseFloat(existing.paidAmount || "0");
      const status =
        paid >= amountNum && amountNum > 0
          ? "paid"
          : paid > 0
            ? "partially_paid"
            : existing.status === "draft"
              ? "sent"
              : existing.status;
      const [updated] = await db
        .update(tourInvoices)
        .set({
          amount: amountNum.toFixed(2),
          issueDate,
          dueDate,
          status,
          items,
          notes,
          meta: { ...(existing.meta as any), discount },
          updatedAt: new Date(),
        })
        .where(eq(tourInvoices.id, existing.id))
        .returning();
      invoice = updated!;
    } else {
      const invoiceNumber = await nextDocumentNumber("TRI");
      const [created] = await db
        .insert(tourInvoices)
        .values({
          number: invoiceNumber,
          tourBookingId: id,
          amount: amountNum.toFixed(2),
          paidAmount: "0.00",
          currency,
          issueDate,
          dueDate,
          status: "sent",
          items,
          notes,
          meta: { discount },
        })
        .returning();
      invoice = created!;
    }

    const paidNum = parseFloat(invoice.paidAmount || "0");
    const newPaymentStatus = paidNum >= amountNum ? "paid" : paidNum > 0 ? "partial" : "unpaid";
    const bookingUpdate: Record<string, any> = {
      totalAmount: amountNum.toFixed(2),
      paymentStatus: newPaymentStatus,
      updatedAt: new Date(),
    };
    if (body.costAmount !== undefined && Number.isFinite(Number(body.costAmount))) {
      bookingUpdate.costAmount = Math.max(0, Number(body.costAmount)).toFixed(2);
    }
    await db.update(tourBookings).set(bookingUpdate).where(eq(tourBookings.id, id));

    const existingPayments = await db
      .select()
      .from(tourInvoicePayments)
      .where(eq(tourInvoicePayments.invoiceId, invoice.id))
      .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));

    try {
      const pdfUrl = await generateTourInvoicePDF({
        invoiceNo: invoice.number,
        issueDate: formatDateId(issueDate),
        dueDate: formatDateId(dueDate),
        statusLabel: INVOICE_STATUS_LABELS[invoice.status] || invoice.status,
        booking,
        items,
        totalAmount: amountNum,
        paidAmount: paidNum,
        currency,
        notes,
        payments: existingPayments.map((p, idx) => {
          const meta = (p.meta as any) || {};
          return {
            terminLabel: meta.terminLabel || `Termin #${idx + 1}`,
            date: formatDateId(p.paidAt),
            method: PAYMENT_METHOD_LABELS[p.method] || p.method,
            reference: p.referenceNumber || "",
            amount: parseFloat(p.amount) || 0,
          };
        }),
      });
      await db.update(tourInvoices).set({ pdfUrl }).where(eq(tourInvoices.id, invoice.id));
      invoice = { ...invoice, pdfUrl };
    } catch (pdfErr) {
      console.error("Failed to generate tour invoice PDF, saved without PDF:", pdfErr);
    }

    const invoiceChannels: ("email" | "whatsapp")[] = [];
    if (body.sendEmail) invoiceChannels.push("email");
    if (body.sendWhatsApp) invoiceChannels.push("whatsapp");
    if (invoiceChannels.length > 0) {
      notificationService
        .sendInvoice({
          clientId: booking.clientId || undefined,
          invoiceNumber: invoice.number,
          recipientName: booking.client?.name || booking.customerName,
          recipientEmail: booking.client?.email || booking.customerEmail || undefined,
          recipientPhone: booking.client?.phone || booking.customerPhone || undefined,
          totalAmount: invoice.amount,
          currency,
          dueDate,
          issueDate,
          channels: invoiceChannels,
        })
        .catch((err) => console.error("[NotificationService] Tour invoice send error:", err));
    }

    return c.json({ success: true, data: invoice }, existing ? 200 : 201);
  } catch (error: any) {
    console.error("Failed to create tour invoice:", error);
    return c.json({ success: false, error: error?.message || "Gagal menerbitkan invoice." }, 500);
  }
});

// POST /api/tour-bookings/:id/pay - Record DP / Termin / Full Payment and auto-issue Receipt (TRR-...)
app.post("/:id/pay", requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) return c.json({ success: false, error: "ID booking tour tidak valid." }, 400);

    const body = await c.req.json().catch(() => ({}));
    const method = body?.method as "bank_transfer" | "deposit" | "cash" | undefined;
    const amountNum = body?.amount !== undefined ? parseFloat(body.amount) : undefined;
    const referenceNumber: string | undefined = body?.referenceNumber;
    const description: string | undefined = body?.description;
    const autoGenerateReceipt: boolean = body?.autoGenerateReceipt !== false;

    if (!method || !["bank_transfer", "deposit", "cash"].includes(method)) {
      return c.json(
        { success: false, error: "Metode pembayaran tidak valid. Pilih Transfer Bank, Saldo Deposit, atau Tunai." },
        400
      );
    }
    if (amountNum === undefined || isNaN(amountNum) || amountNum <= 0) {
      return c.json({ success: false, error: "Nominal pembayaran harus lebih besar dari 0." }, 400);
    }

    const booking = await db.query.tourBookings.findFirst({
      where: eq(tourBookings.id, id),
      with: { client: true },
    });
    if (!booking) return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);

    // Ensure invoice exists before recording payment
    let invoice = await getActiveInvoice(id);
    if (!invoice) {
      const invAmount = Number(booking.totalAmount || 0);
      if (invAmount <= 0) {
        return c.json(
          { success: false, error: "Total tagihan masih 0. Isi rincian harga dan terbitkan invoice terlebih dahulu." },
          400
        );
      }
      const items = buildDefaultBookingItems(booking);
      const invNumber = await nextDocumentNumber("TRI");
      const [created] = await db
        .insert(tourInvoices)
        .values({
          number: invNumber,
          tourBookingId: id,
          amount: invAmount.toFixed(2),
          paidAmount: "0.00",
          currency: booking.currency || "SAR",
          issueDate: new Date(),
          dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
          status: "sent",
          items,
          notes: null,
        })
        .returning();
      invoice = created!;
    }

    const activeInvoice = invoice;
    const totalInvoiceAmount = parseFloat(activeInvoice.amount);
    const currentPaidAmount = parseFloat(activeInvoice.paidAmount || "0");
    const remainingBalance = Math.max(0, Number((totalInvoiceAmount - currentPaidAmount).toFixed(2)));
    const currency = activeInvoice.currency || booking.currency || "SAR";

    if (remainingBalance <= 0) {
      return c.json({ success: false, error: "Pesanan tour ini sudah lunas. Tidak ada sisa tagihan." }, 400);
    }

    const paymentResult = await db.transaction(async (tx) => {
      const effectivePayAmount = Math.min(amountNum, remainingBalance);

      if (method === "deposit") {
        if (!booking.clientId) {
          throw new Error("Klien tidak ditemukan untuk pemotongan saldo deposit.");
        }
        const depRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, booking.clientId))
          .limit(1);
        const currentDepositBalance = depRows.length > 0 ? parseFloat(depRows[0]!.currentBalance) : 0;
        if (currentDepositBalance < effectivePayAmount) {
          throw new Error(
            `Saldo deposit tidak mencukupi. Saldo saat ini: SAR ${currentDepositBalance.toLocaleString()}, diperlukan: SAR ${effectivePayAmount.toLocaleString()}`
          );
        }

        const newDepositBalance = currentDepositBalance - effectivePayAmount;
        const newTotalUsed = (depRows.length > 0 ? parseFloat(depRows[0]!.totalUsed) : 0) + effectivePayAmount;

        await tx
          .update(clientDeposits)
          .set({
            currentBalance: newDepositBalance.toFixed(2),
            totalUsed: newTotalUsed.toFixed(2),
            lastTransactionAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(clientDeposits.clientId, booking.clientId));

        await tx.insert(depositTransactions).values({
          clientId: booking.clientId,
          type: "usage",
          amount: effectivePayAmount.toFixed(2),
          balanceBefore: currentDepositBalance.toFixed(2),
          balanceAfter: newDepositBalance.toFixed(2),
          currency: "SAR",
          status: "completed",
          description: description || `Pembayaran Paket Tour ${booking.number}`,
          referenceNumber: referenceNumber || `DEP-TR-${Date.now()}`,
          processedAt: new Date(),
        });
      }

      const newPaidTotal = Number((currentPaidAmount + effectivePayAmount).toFixed(2));
      const newRemaining = Math.max(0, Number((totalInvoiceAmount - newPaidTotal).toFixed(2)));
      const isPaidFull = newPaidTotal >= totalInvoiceAmount;

      const existingPayments = await tx
        .select({ id: tourInvoicePayments.id })
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, activeInvoice.id));
      const terminNumber = existingPayments.length + 1;
      const terminLabel = getTerminLabel(terminNumber, isPaidFull);
      const receiptNumber = await nextDocumentNumber("TRR", { executor: tx });

      const [paymentRecord] = await tx
        .insert(tourInvoicePayments)
        .values({
          invoiceId: activeInvoice.id,
          amount: effectivePayAmount.toFixed(2),
          currency,
          method,
          referenceNumber: referenceNumber || (method === "deposit" ? `DEP-${Date.now()}` : `PAY-${Date.now()}`),
          paidAt: new Date(),
          status: "completed",
          meta: {
            description: description || null,
            termin: terminNumber,
            terminLabel,
            receiptNumber: autoGenerateReceipt ? receiptNumber : null,
          },
        })
        .returning();

      await tx
        .update(tourInvoices)
        .set({
          paidAmount: newPaidTotal.toFixed(2),
          status: isPaidFull ? "paid" : "partially_paid",
          updatedAt: new Date(),
        })
        .where(eq(tourInvoices.id, activeInvoice.id));

      const nextBookingStatus = booking.status === "pending" ? "confirmed" : booking.status;

      await tx
        .update(tourBookings)
        .set({
          paymentStatus: isPaidFull ? "paid" : "partial",
          status: nextBookingStatus,
          updatedAt: new Date(),
        })
        .where(eq(tourBookings.id, id));

      return {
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

    // Refresh invoice PDF with updated paid amount & payment schedule
    try {
      const updatedPayments = await db
        .select()
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, activeInvoice.id))
        .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));
      const refreshedPdf = await generateTourInvoicePDF({
        invoiceNo: activeInvoice.number,
        issueDate: formatDateId(activeInvoice.issueDate),
        dueDate: formatDateId(activeInvoice.dueDate),
        statusLabel: paymentResult.isPaidFull ? "Lunas" : "Dibayar Sebagian",
        booking,
        items: Array.isArray(activeInvoice.items) && activeInvoice.items.length > 0 ? activeInvoice.items : buildDefaultBookingItems(booking),
        totalAmount: totalInvoiceAmount,
        paidAmount: paymentResult.newPaidTotal,
        currency,
        notes: activeInvoice.notes,
        payments: updatedPayments.map((p, idx) => {
          const meta = (p.meta as any) || {};
          return {
            terminLabel: meta.terminLabel || `Termin #${idx + 1}`,
            date: formatDateId(p.paidAt),
            method: PAYMENT_METHOD_LABELS[p.method] || p.method,
            reference: p.referenceNumber || "",
            amount: parseFloat(p.amount) || 0,
          };
        }),
      });
      await db.update(tourInvoices).set({ pdfUrl: refreshedPdf }).where(eq(tourInvoices.id, activeInvoice.id));
    } catch (invPdfErr) {
      console.warn("Deferred tour invoice PDF refresh:", invPdfErr);
    }

    let createdReceipt: any = null;
    if (autoGenerateReceipt) {
      const issueDate = new Date();
      let pdfUrl: string | null = null;
      try {
        pdfUrl = await generateTourReceiptPDF({
          receiptNo: paymentResult.receiptNumber,
          receiptDate: formatDateId(issueDate),
          booking,
          invoice: activeInvoice,
          client: booking.client,
          totalAmount: totalInvoiceAmount,
          paidAmount: paymentResult.effectivePayAmount,
          balanceDue: paymentResult.newRemaining,
          terminNumber: paymentResult.terminNumber,
          terminLabel: paymentResult.terminLabel,
          paymentMethod: PAYMENT_METHOD_LABELS[method] || method,
          referenceNumber: paymentResult.payment.referenceNumber,
          description: description || null,
        });
      } catch (pdfErr) {
        console.error("Tour receipt PDF generation deferred:", pdfErr);
      }

      const [receiptRow] = await db
        .insert(tourReceipts)
        .values({
          number: paymentResult.receiptNumber,
          tourBookingId: id,
          tourInvoiceId: activeInvoice.id,
          paymentId: paymentResult.payment.id,
          totalAmount: totalInvoiceAmount.toFixed(2),
          paidAmount: paymentResult.effectivePayAmount.toFixed(2),
          balanceDue: paymentResult.newRemaining.toFixed(2),
          currency,
          issueDate,
          payerName: booking.client?.name || booking.customerName,
          payerEmail: booking.client?.email || booking.customerEmail || null,
          payerPhone: booking.client?.phone || booking.customerPhone || null,
          payerAddress: booking.client?.address || null,
          notes: description || null,
          pdfUrl,
          meta: {
            paymentId: paymentResult.payment.id,
            termin: paymentResult.terminNumber,
            terminLabel: paymentResult.terminLabel,
            referenceNumber: paymentResult.payment.referenceNumber,
            method,
            description: description || null,
          },
        })
        .returning();

      createdReceipt = receiptRow;
    }

    return c.json({
      success: true,
      data: {
        payment: paymentResult.payment,
        receipt: createdReceipt,
        summary: {
          totalAmount: totalInvoiceAmount,
          paidAmount: paymentResult.newPaidTotal,
          remainingBalance: paymentResult.newRemaining,
          paymentStatus: paymentResult.isPaidFull ? "paid" : "partial",
        },
      },
    });
  } catch (error: any) {
    console.error("Failed to record tour payment:", error);
    return c.json({ success: false, error: error?.message || "Gagal mencatat pembayaran." }, 400);
  }
});

// DELETE /api/tour-bookings/:id/payments/:paymentId - Void a payment and recalculate invoice/booking
app.delete("/:id/payments/:paymentId", requireAdminOrFinance, async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    const paymentId = parseInt(c.req.param("paymentId"), 10);
    if (isNaN(id) || isNaN(paymentId)) {
      return c.json({ success: false, error: "ID tidak valid." }, 400);
    }

    const booking = await db.query.tourBookings.findFirst({ where: eq(tourBookings.id, id) });
    if (!booking) return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);

    const invoice = await getActiveInvoice(id);
    if (!invoice) return c.json({ success: false, error: "Invoice tidak ditemukan." }, 404);

    const paymentRows = await db
      .select()
      .from(tourInvoicePayments)
      .where(eq(tourInvoicePayments.id, paymentId))
      .limit(1);
    const payment = paymentRows[0];
    if (!payment || payment.invoiceId !== invoice.id) {
      return c.json({ success: false, error: "Transaksi pembayaran tidak ditemukan." }, 404);
    }

    await db.transaction(async (tx) => {
      if (payment.method === "deposit" && booking.clientId) {
        const refundAmt = parseFloat(payment.amount);
        const depRows = await tx
          .select()
          .from(clientDeposits)
          .where(eq(clientDeposits.clientId, booking.clientId))
          .limit(1);
        if (depRows[0]) {
          const before = parseFloat(depRows[0].currentBalance);
          const after = before + refundAmt;
          const newUsed = Math.max(0, parseFloat(depRows[0].totalUsed) - refundAmt);
          await tx
            .update(clientDeposits)
            .set({
              currentBalance: after.toFixed(2),
              totalUsed: newUsed.toFixed(2),
              lastTransactionAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(clientDeposits.clientId, booking.clientId));

          await tx.insert(depositTransactions).values({
            clientId: booking.clientId,
            type: "refund",
            amount: refundAmt.toFixed(2),
            balanceBefore: before.toFixed(2),
            balanceAfter: after.toFixed(2),
            currency: "SAR",
            status: "completed",
            description: `Pembatalan pembayaran Tour ${booking.number}`,
            referenceNumber: `REV-${payment.referenceNumber || payment.id}`,
            processedAt: new Date(),
          });
        }
      }

      await tx.delete(tourReceipts).where(eq(tourReceipts.paymentId, paymentId));
      await tx.delete(tourInvoicePayments).where(eq(tourInvoicePayments.id, paymentId));

      const remainingPayments = await tx
        .select()
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, invoice.id));
      const newPaid = remainingPayments.reduce((sum, p) => sum + parseFloat(p.amount), 0);
      const totalAmt = parseFloat(invoice.amount);
      const isPaidFull = newPaid >= totalAmt && totalAmt > 0;
      const invStatus = isPaidFull ? "paid" : newPaid > 0 ? "partially_paid" : "sent";
      const bkgPayStatus = isPaidFull ? "paid" : newPaid > 0 ? "partial" : "unpaid";

      await tx
        .update(tourInvoices)
        .set({ paidAmount: newPaid.toFixed(2), status: invStatus, updatedAt: new Date() })
        .where(eq(tourInvoices.id, invoice.id));

      await tx
        .update(tourBookings)
        .set({ paymentStatus: bkgPayStatus, updatedAt: new Date() })
        .where(eq(tourBookings.id, id));
    });

    return c.json({ success: true, message: "Pembayaran dan kwitansi terkait berhasil dibatalkan." });
  } catch (error: any) {
    console.error("Failed to delete tour payment:", error);
    return c.json({ success: false, error: error?.message || "Gagal membatalkan pembayaran." }, 500);
  }
});

export default app;
