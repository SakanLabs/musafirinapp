import { Hono } from "hono";
import { db } from "../db";
import { bookings, invoices, vouchers, transportationBookings, transportationInvoices, transportationVouchers, transportationRoutes, serviceOrders, serviceOrderInvoices, serviceOrderReceipts, clients, bookingItems, bookingItemPricingPeriods, receipts, customLaRequests, customLaInvoices, customLaReceipts, tourBookings, tourPackages, tourInvoices, tourInvoicePayments, tourReceipts } from "../db/schema";
import { eq, desc, asc, inArray, and } from "drizzle-orm";
import { supabaseAuth } from "../middleware/supabaseAuth";
import {
  generateTourInvoicePDF,
  generateTourReceiptPDF,
  fileExistsInMinio,
  getFileStreamFromMinio,
} from "../utils/pdf";

const app = new Hono();

// Apply Supabase Auth middleware to all routes in this file
app.use("/*", supabaseAuth);

// GET /api/public/bookings
app.get("/", async (c) => {
  try {
    const user = (c as any).get('supabaseUser'); // Extracted from middleware
    const clientId = user.clientId;
    
    // If clientId is undefined, the user hasn't made any bookings yet
    if (!clientId) {
      return c.json({ success: true, data: [] });
    }

    const userBookings = await db
      .select()
      .from(bookings)
      .where(eq(bookings.clientId, clientId))
      .orderBy(desc(bookings.createdAt));

    if (userBookings.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const bookingIds = userBookings.map(b => b.id);

    // Fetch related invoices and vouchers
    const relatedInvoices = await db.select().from(invoices).where(inArray(invoices.bookingId, bookingIds));
    const relatedVouchers = await db.select().from(vouchers).where(inArray(vouchers.bookingId, bookingIds));
    const relatedReceipts = await db.select().from(receipts).where(inArray(receipts.bookingId, bookingIds));
    
    const formattedBookings = userBookings.map(booking => {
      const bInvoice = relatedInvoices.find(i => i.bookingId === booking.id);
      const bVoucher = relatedVouchers.find(v => v.bookingId === booking.id);
      const bReceipts = relatedReceipts.filter(r => r.bookingId === booking.id);
      return {
        id: booking.id,
        code: booking.code,
        hotelName: booking.hotelName,
        city: booking.city,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        totalAmount: booking.totalAmount,
        paymentStatus: booking.paymentStatus,
        bookingStatus: booking.bookingStatus,
        mealPlan: booking.mealPlan,
        hotelConfirmationNo: booking.hotelConfirmationNo,
        createdAt: booking.createdAt,
        invoicePdfUrl: bInvoice?.pdfUrl || null,
        invoiceNumber: bInvoice?.number || null,
        invoiceStatus: bInvoice?.status || null,
        voucherPdfUrl: bVoucher?.pdfUrl || null,
        voucher: bVoucher || null,
        receipts: bReceipts,
      }
    });

    return c.json({ success: true, data: formattedBookings });
    
  } catch (error) {
    console.error("Fetch bookings failed:", error);
    return c.json({ success: false, error: "Internal Server Error during fetching bookings" }, 500);
  }
});

// GET /api/public/bookings/:code
app.get("/:code", async (c) => {
  try {
    const user = (c as any).get('supabaseUser');
    const clientId = user.clientId;
    const bookingCode = c.req.param("code");

    if (!clientId) {
      return c.json({ success: false, error: "Booking not found" }, 404);
    }

    const bookingResult = await db
      .select()
      .from(bookings)
      .where(eq(bookings.code, bookingCode));

    const booking = bookingResult[0];
    if (!booking || booking.clientId !== clientId) {
      return c.json({ success: false, error: "Booking not found" }, 404);
    }

    // Get client info
    const clientResult = await db
      .select()
      .from(clients)
      .where(eq(clients.id, booking.clientId))
      .limit(1);

    // Get booking items with pricing periods
    const items = await db
      .select()
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, booking.id));

    const itemsWithPricingPeriods = await Promise.all(
      items.map(async (item) => {
        if (item.hasPricingPeriods) {
          const pricingPeriods = await db
            .select()
            .from(bookingItemPricingPeriods)
            .where(eq(bookingItemPricingPeriods.bookingItemId, item.id));
          return { ...item, pricingPeriods };
        }
        return item;
      })
    );

    // Get invoice and voucher
    const invoiceResult = await db.select().from(invoices).where(eq(invoices.bookingId, booking.id));
    const voucherResult = await db.select().from(vouchers).where(eq(vouchers.bookingId, booking.id));

    // Get receipts for this booking
    const receiptResult = await db
      .select()
      .from(receipts)
      .where(eq(receipts.bookingId, booking.id));

    return c.json({ 
      success: true, 
      data: {
        id: booking.id,
        code: booking.code,
        clientId: booking.clientId,
        hotelName: booking.hotelName,
        city: booking.city,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        totalAmount: booking.totalAmount,
        paymentStatus: booking.paymentStatus,
        bookingStatus: booking.bookingStatus,
        mealPlan: booking.mealPlan,
        hotelConfirmationNo: booking.hotelConfirmationNo,
        meta: booking.meta,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
        client: clientResult[0] || null,
        items: itemsWithPricingPeriods,
        invoice: invoiceResult[0] || null,
        invoicePdfUrl: invoiceResult[0]?.pdfUrl || null,
        voucher: voucherResult[0] || null,
        voucherPdfUrl: voucherResult[0]?.pdfUrl || null,
        receipts: receiptResult,
      } 
    });
  } catch (error) {
    console.error("Fetch booking detail failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/transportation/list
app.get("/transportation/list", async (c) => {
  try {
    const user = (c as any).get('supabaseUser');
    const clientId = user.clientId;
    
    if (!clientId) {
      return c.json({ success: true, data: [] });
    }

    const tBookings = await db
      .select()
      .from(transportationBookings)
      .where(eq(transportationBookings.clientId, clientId))
      .orderBy(desc(transportationBookings.createdAt));

    if (tBookings.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const bookingIds = tBookings.map(b => b.id);

    const relatedInvoices = await db.select().from(transportationInvoices).where(inArray(transportationInvoices.transportationBookingId, bookingIds));
    const relatedVouchers = await db.select().from(transportationVouchers).where(inArray(transportationVouchers.transportationBookingId, bookingIds));
    const allRoutes = await db.select().from(transportationRoutes).where(inArray(transportationRoutes.transportationBookingId, bookingIds));
    
    const formattedBookings = tBookings.map(booking => {
      const bInvoice = relatedInvoices.find(i => i.transportationBookingId === booking.id);
      const bVoucher = relatedVouchers.find(v => v.transportationBookingId === booking.id);
      const bookingRoutes = allRoutes.filter(r => r.transportationBookingId === booking.id).sort((a, b) => 
        new Date(a.pickupDateTime).getTime() - new Date(b.pickupDateTime).getTime()
      );
      
      // Parse notes if it's JSON, otherwise use as-is
      let cleanNotes = booking.notes;
      if (booking.notes) {
        try {
          const parsedNotes = JSON.parse(booking.notes);
          // If it's our meta object, extract only the notes field
          if (parsedNotes.notes) {
            cleanNotes = parsedNotes.notes;
          } else if (parsedNotes.source === 'B2C_WEB') {
            // It's our booking meta, not a user note
            cleanNotes = null;
          }
        } catch {
          // Not JSON, use as-is
        }
      }

      // Get first route for summary
      const firstRoute = bookingRoutes[0];

      return {
        id: booking.id,
        number: booking.number,
        customerName: booking.customerName,
        customerPhone: booking.customerPhone,
        customerEmail: booking.customerEmail,
        status: booking.status,
        totalAmount: booking.totalAmount,
        currency: booking.currency,
        notes: cleanNotes,
        createdAt: booking.createdAt,
        invoice: bInvoice ? {
          number: bInvoice.number,
          amount: bInvoice.amount,
          status: bInvoice.status
        } : null,
        voucher: bVoucher ? {
          number: bVoucher.number
        } : null,
        // First route summary
        pickupDateTime: firstRoute?.pickupDateTime || null,
        originLocation: firstRoute?.originLocation || null,
        destinationLocation: firstRoute?.destinationLocation || null,
        vehicleType: firstRoute?.vehicleType || null,
        totalRoutes: bookingRoutes.length
      }
    });

    return c.json({ success: true, data: formattedBookings });
    
  } catch (error) {
    console.error("Fetch transportation bookings failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/transportation/:id - Get transportation booking detail
app.get("/transportation/:id", async (c) => {
  try {
    const user = (c as any).get('supabaseUser');
    const bookingId = parseInt(c.req.param('id'));
    const clientId = user.clientId;
    
    if (!clientId) {
      return c.json({ success: false, error: "Unauthorized" }, 401);
    }

    if (isNaN(bookingId)) {
      return c.json({ success: false, error: "Invalid booking ID" }, 400);
    }

    const booking = await db
      .select()
      .from(transportationBookings)
      .where(eq(transportationBookings.id, bookingId))
      .limit(1);

    if (booking.length === 0) {
      return c.json({ success: false, error: "Booking not found" }, 404);
    }

    // Verify ownership
    if (booking[0]!.clientId !== clientId) {
      return c.json({ success: false, error: "Booking not found" }, 404);
    }

    // Get routes
    const routes = await db
      .select()
      .from(transportationRoutes)
      .where(eq(transportationRoutes.transportationBookingId, bookingId))
      .orderBy(transportationRoutes.pickupDateTime);

    // Get invoice
    const invoice = await db
      .select()
      .from(transportationInvoices)
      .where(eq(transportationInvoices.transportationBookingId, bookingId))
      .limit(1);

    // Get voucher
    const voucher = await db
      .select()
      .from(transportationVouchers)
      .where(eq(transportationVouchers.transportationBookingId, bookingId))
      .limit(1);

    return c.json({
      success: true,
      data: {
        ...booking[0],
        routes: routes,
        invoice: invoice[0] || null,
        voucher: voucher[0] || null
      }
    });
    
  } catch (error) {
    console.error("Fetch transportation booking detail failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/service-orders/list
app.get("/service-orders/list", async (c) => {
  try {
    const user = (c as any).get('supabaseUser');
    const clientId = user.clientId;
    
    if (!clientId) {
      return c.json({ success: true, data: [] });
    }

    const sOrders = await db
      .select()
      .from(serviceOrders)
      .where(eq(serviceOrders.clientId, clientId))
      .orderBy(desc(serviceOrders.createdAt));

    if (sOrders.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const orderIds = sOrders.map(b => b.id);

    const relatedInvoices = await db.select().from(serviceOrderInvoices).where(inArray(serviceOrderInvoices.serviceOrderId, orderIds));
    const relatedReceipts = await db.select().from(serviceOrderReceipts).where(inArray(serviceOrderReceipts.serviceOrderId, orderIds));
    
    const formattedOrders = sOrders.map(order => {
      const bInvoice = relatedInvoices.find(i => i.serviceOrderId === order.id);
      const bReceipt = relatedReceipts.find(r => r.serviceOrderId === order.id);
      return {
        ...order,
        invoice: bInvoice || null,
        receipt: bReceipt || null
      }
    });

    return c.json({ success: true, data: formattedOrders });
    
  } catch (error) {
    console.error("Fetch service orders failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/custom-la/list
app.get("/custom-la/list", async (c) => {
  try {
    const user = (c as any).get('supabaseUser');
    const clientId = user.clientId;
    
    if (!clientId) {
      return c.json({ success: true, data: [] });
    }

    const laRequests = await db
      .select()
      .from(customLaRequests)
      .where(eq(customLaRequests.clientId, clientId))
      .orderBy(desc(customLaRequests.createdAt));

    if (laRequests.length === 0) {
      return c.json({ success: true, data: [] });
    }

    const requestIds = laRequests.map(r => r.id);

    // Fetch related invoices and receipts
    const relatedInvoices = await db.select().from(customLaInvoices).where(inArray(customLaInvoices.customLaRequestId, requestIds));
    const relatedReceipts = await db.select().from(customLaReceipts).where(inArray(customLaReceipts.customLaRequestId, requestIds));
    
    // Fetch related sub-bookings to calculate summaries
    const relatedHotels = await db.select().from(bookings).where(inArray(bookings.customLaRequestId, requestIds));
    const relatedTransports = await db.select().from(transportationBookings).where(inArray(transportationBookings.customLaRequestId, requestIds));
    const relatedServices = await db.select().from(serviceOrders).where(inArray(serviceOrders.customLaRequestId, requestIds));

    const formattedRequests = laRequests.map(request => {
      const bInvoice = relatedInvoices.find(i => i.customLaRequestId === request.id);
      const bReceipt = relatedReceipts.find(r => r.customLaRequestId === request.id);
      
      const hotels = relatedHotels.filter(h => h.customLaRequestId === request.id);
      const transports = relatedTransports.filter(t => t.customLaRequestId === request.id);
      const services = relatedServices.filter(s => s.customLaRequestId === request.id);

      return {
        ...request,
        subBookings: {
          hotels,
          transports,
          services
        },
        invoice: bInvoice || null,
        receipt: bReceipt || null
      }
    });

    return c.json({ success: true, data: formattedRequests });
    
  } catch (error) {
    console.error("Fetch custom LA requests failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/tours/list
app.get("/tours/list", async (c) => {
  try {
    const user = (c as any).get("supabaseUser");
    const clientId = user.clientId;

    if (!clientId) {
      return c.json({ success: true, data: [] });
    }

    const rows = await db.query.tourBookings.findMany({
      where: eq(tourBookings.clientId, clientId),
      with: {
        tourPackage: true,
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

    const formatted = rows.map((row) => {
      const { costAmount: _hiddenCost, ...publicRow } = row;
      const latestInvoice = allInvoices.find((inv) => inv.tourBookingId === row.id && inv.status !== "cancelled") || null;
      const rowReceipts = allReceipts.filter((r) => r.tourBookingId === row.id);
      return {
        ...publicRow,
        packageSlug: row.tourPackage?.slug || null,
        packageCity: row.tourPackage?.city || row.customDetails?.startCity || null,
        packageCoverImageUrl: row.tourPackage?.coverImageUrl || null,
        invoiceNumber: latestInvoice?.number || null,
        invoiceStatus: latestInvoice?.status || null,
        paidAmount: latestInvoice?.paidAmount || "0.00",
        receiptsCount: rowReceipts.length,
      };
    });

    return c.json({ success: true, data: formatted });
  } catch (error) {
    console.error("Fetch tour bookings failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/tours/:id
app.get("/tours/:id", async (c) => {
  try {
    const user = (c as any).get("supabaseUser");
    const clientId = user.clientId;
    const idParam = c.req.param("id");

    if (!clientId) {
      return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);
    }

    const numericId = /^\d+$/.test(idParam) ? parseInt(idParam, 10) : null;
    const booking = await db.query.tourBookings.findFirst({
      where: numericId !== null
        ? and(eq(tourBookings.id, numericId), eq(tourBookings.clientId, clientId))
        : and(eq(tourBookings.number, idParam), eq(tourBookings.clientId, clientId)),
      with: {
        tourPackage: true,
      },
    });

    if (!booking) {
      return c.json({ success: false, error: "Booking tour tidak ditemukan." }, 404);
    }

    const [invoicesList, receiptsList] = await Promise.all([
      db
        .select()
        .from(tourInvoices)
        .where(eq(tourInvoices.tourBookingId, booking.id))
        .orderBy(desc(tourInvoices.createdAt), desc(tourInvoices.id)),
      db
        .select()
        .from(tourReceipts)
        .where(eq(tourReceipts.tourBookingId, booking.id))
        .orderBy(desc(tourReceipts.createdAt), desc(tourReceipts.id)),
    ]);

    const activeInvoice = invoicesList.find((inv) => inv.status !== "cancelled") || null;

    let payments: any[] = [];
    if (activeInvoice) {
      const rawPayments = await db
        .select()
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, activeInvoice.id))
        .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));

      payments = rawPayments.map((p, idx) => {
        const meta = (p.meta as any) || {};
        const matchedReceipt = receiptsList.find((r) => r.paymentId === p.id);
        return {
          id: p.id,
          amount: p.amount,
          currency: p.currency,
          method: p.method,
          referenceNumber: p.referenceNumber,
          paidAt: p.paidAt,
          termin: meta.termin || idx + 1,
          terminLabel: meta.terminLabel || `Termin #${idx + 1}`,
          receiptNumber: matchedReceipt?.number || null,
        };
      });
      payments.reverse();
    }

    const totalAmount = activeInvoice ? parseFloat(activeInvoice.amount) : parseFloat(booking.totalAmount || "0");
    const paidAmount = activeInvoice ? parseFloat(activeInvoice.paidAmount || "0") : 0;
    const remainingBalance = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
    const paymentStatus = paidAmount >= totalAmount && totalAmount > 0 ? "paid" : paidAmount > 0 ? "partial" : "unpaid";

    const { costAmount: _hiddenCost, ...publicBooking } = booking;

    return c.json({
      success: true,
      data: {
        ...publicBooking,
        invoice: activeInvoice,
        payments,
        receipts: receiptsList,
        billingSummary: {
          totalAmount,
          paidAmount,
          remainingBalance,
          paymentStatus,
          currency: activeInvoice?.currency || booking.currency || "SAR",
        },
      },
    });
  } catch (error) {
    console.error("Fetch tour booking detail failed:", error);
    return c.json({ success: false, error: "Internal Server Error" }, 500);
  }
});

// GET /api/public/bookings/tours/:id/documents/:kind/:number - Customer authenticated PDF download
app.get("/tours/:id/documents/:kind/:number", async (c) => {
  try {
    const user = (c as any).get("supabaseUser");
    const clientId = user.clientId;
    const bookingId = parseInt(c.req.param("id"), 10);
    const kind = c.req.param("kind");
    const number = c.req.param("number").trim();

    if (!clientId || isNaN(bookingId) || !["invoice", "receipt"].includes(kind)) {
      return c.json({ success: false, error: "Dokumen tidak ditemukan." }, 404);
    }

    const booking = await db.query.tourBookings.findFirst({
      where: and(eq(tourBookings.id, bookingId), eq(tourBookings.clientId, clientId)),
      with: { client: true },
    });
    if (!booking) {
      return c.json({ success: false, error: "Booking tidak ditemukan." }, 404);
    }

    const formatId = (d: Date | string | null | undefined) =>
      d ? new Date(d).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "-";

    let objectKey = "";
    let regenerate: (() => Promise<unknown>) | null = null;

    if (kind === "invoice") {
      const invoice = await db.query.tourInvoices.findFirst({
        where: and(eq(tourInvoices.number, number), eq(tourInvoices.tourBookingId, booking.id)),
      });
      if (!invoice) return c.json({ success: false, error: "Invoice tidak ditemukan." }, 404);
      const rawPayments = await db
        .select()
        .from(tourInvoicePayments)
        .where(eq(tourInvoicePayments.invoiceId, invoice.id))
        .orderBy(asc(tourInvoicePayments.paidAt), asc(tourInvoicePayments.id));
      objectKey = `invoices/${invoice.number}.pdf`;
      regenerate = () =>
        generateTourInvoicePDF({
          invoiceNo: invoice.number,
          issueDate: formatId(invoice.issueDate),
          dueDate: formatId(invoice.dueDate),
          statusLabel: invoice.status,
          booking,
          items: Array.isArray(invoice.items) ? invoice.items : [],
          totalAmount: Number(invoice.amount),
          paidAmount: Number(invoice.paidAmount),
          currency: invoice.currency,
          notes: invoice.notes,
          payments: rawPayments.map((p, idx) => {
            const meta = (p.meta as any) || {};
            return {
              terminLabel: meta.terminLabel || `Termin #${idx + 1}`,
              date: formatId(p.paidAt),
              method: p.method === "deposit" ? "Saldo Deposit" : p.method === "cash" ? "Tunai" : "Transfer Bank",
              reference: p.referenceNumber || "",
              amount: parseFloat(p.amount) || 0,
            };
          }),
        });
    } else {
      const receipt = await db.query.tourReceipts.findFirst({
        where: and(eq(tourReceipts.number, number), eq(tourReceipts.tourBookingId, booking.id)),
        with: { invoice: true },
      });
      if (!receipt) return c.json({ success: false, error: "Kwitansi tidak ditemukan." }, 404);
      const meta = (receipt.meta as any) || {};
      objectKey = `receipts/${receipt.number}.pdf`;
      regenerate = () =>
        generateTourReceiptPDF({
          receiptNo: receipt.number,
          receiptDate: formatId(receipt.issueDate),
          booking,
          invoice: receipt.invoice,
          client: booking.client,
          totalAmount: Number(receipt.totalAmount),
          paidAmount: Number(receipt.paidAmount),
          balanceDue: Number(receipt.balanceDue),
          terminNumber: meta.termin || 1,
          terminLabel: meta.terminLabel || "Pembayaran",
          paymentMethod: meta.method === "deposit" ? "Saldo Deposit" : meta.method === "cash" ? "Tunai" : "Transfer Bank",
          referenceNumber: meta.referenceNumber || "-",
          description: meta.description || null,
          notes: receipt.notes,
        });
    }

    if (!(await fileExistsInMinio(objectKey)) && regenerate) {
      await regenerate();
    }
    const stream = await getFileStreamFromMinio(objectKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    const pdfBuffer = Buffer.concat(chunks);

    c.header("Content-Type", "application/pdf");
    c.header("Content-Disposition", `inline; filename="${number}.pdf"`);
    c.header("Content-Length", pdfBuffer.length.toString());
    return c.body(pdfBuffer as any);
  } catch (error) {
    console.error("Failed to download tour document:", error);
    return c.json({ success: false, error: "Gagal mengunduh dokumen PDF." }, 500);
  }
});

export default app;
