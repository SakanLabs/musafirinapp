import { Hono } from "hono";
import { db } from "../db";
import { clients, bookings, invoices, bookingItems, transportationBookings, transportationRoutes, transportationInvoices, user, customLaRequests, serviceOrders, hotels, serviceMaster, tourPackages, tourPackageVehicles, tourPackageAddons, tourBookings, type TourBookingSelectedAddon } from "../db/schema";
import { eq, inArray, and } from "drizzle-orm";
import { supabaseAuth } from "../middleware/supabaseAuth";
import { notifyAdminNewBooking } from "../lib/notification";
import { nextDocumentNumber } from "../services/DocumentNumberService";

const app = new Hono();

app.use("/*", supabaseAuth);

const generateBookingCode = (prefix: string, executor?: any) => {
  return nextDocumentNumber(prefix, { executor });
};

// Helper to get or create client
async function getOrCreateClient(email: string, customerName?: string, customerPhone?: string) {
  let client = await db.query.clients.findFirst({
    where: eq(clients.email, email)
  });

  if (!client) {
    const newClient = await db.insert(clients).values({
      name: customerName || email.split('@')[0] || "Unknown",
      email: email,
      phone: customerPhone || null,
      isActive: true
    }).returning({ id: clients.id });
    return newClient[0]!.id;
  }

  return client.id;
}

// POST /api/public/checkout - Universal checkout
app.post("/", async (c) => {
  try {
    const supabaseUser = (c as any).get('supabaseUser');
    const body = await c.req.json();
    const { type } = body;

    if (type === 'hotel') {
      return handleHotelCheckout(c, supabaseUser, body);
    } else if (type === 'transportation') {
      return handleTransportationCheckout(c, supabaseUser, body);
    } else if (type === 'custom_la') {
      return handleCustomLaCheckout(c, supabaseUser, body);
    } else if (type === 'tour') {
      return handleTourCheckout(c, supabaseUser, body);
    } else if (type === 'custom_tour') {
      return handleCustomTourCheckout(c, supabaseUser, body);
    }

    return c.json({ success: false, error: "Invalid checkout type." }, 400);

  } catch (error) {
    console.error("Checkout failed:", error);
    return c.json({ success: false, error: "Internal Server Error during checkout" }, 500);
  }
});

async function handleHotelCheckout(c: any, user: any, body: any) {
  const clientId = await getOrCreateClient(user.email, body.customerName, body.customerPhone);

  const checkInDate = new Date(body.hotel.checkIn);
  const checkOutDate = new Date(body.hotel.checkOut);
  const diffTime = checkOutDate.getTime() - checkInDate.getTime();
  const nights = Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));

  const rooms = body.items || [{ roomType: "Double", roomCount: 1, unitPrice: body.totalAmount || "0.00" }];

  let calculatedTotalAmount = 0;
  for (const room of rooms) {
    const uPrice = parseFloat(room.unitPrice || body.totalAmount || 0);
    const rCount = parseInt(room.roomCount || 1, 10);
    calculatedTotalAmount += uPrice * rCount * nights;
  }

  const newBooking = await db.insert(bookings).values({
    code: await generateBookingCode("BKG-WEB"),
    clientId: clientId,
    hotelName: body.hotel.hotelName || "TBD",
    city: body.hotel.city || "Makkah",
    mealPlan: body.hotel.mealPlan || "Room Only",
    checkIn: checkInDate,
    checkOut: checkOutDate,
    totalAmount: calculatedTotalAmount.toFixed(2),
    paymentStatus: "unpaid",
    bookingStatus: "pending",
    meta: { source: "B2C_WEB", items: rooms, nights: nights }
  }).returning({ id: bookings.id });

  const bookingId = newBooking[0]!.id;

  for (const room of rooms) {
    await db.insert(bookingItems).values({
      bookingId: bookingId,
      roomType: room.roomType || "Double",
      roomCount: room.roomCount || 1,
      unitPrice: room.unitPrice?.toString() || body.totalAmount?.toString() || "0.00",
      hotelCostPrice: "0.00",
      hasPricingPeriods: false,
    });
  }

  await db.insert(invoices).values({
    number: await generateBookingCode("INV-WEB"),
    bookingId: bookingId,
    amount: calculatedTotalAmount.toFixed(2),
    currency: "SAR",
    issueDate: new Date(),
    dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    status: "draft"
  });

  const bookingCode = `BKG-WEB-${new Date().getFullYear()}-${bookingId}`;

  // Notify admin
  notifyAdminNewBooking({
    type: 'public_hotel_checkout',
    bookingCode,
    customerName: body.customerName || user.email,
    customerPhone: body.customerPhone || null,
    customerEmail: user.email,
    title: `Checkout Hotel Web - ${body.hotel.hotelName || 'TBD'}`,
    details: {
      'Hotel': body.hotel.hotelName || 'TBD',
      'Kota': body.hotel.city || 'Makkah',
      'Check-in': checkInDate.toLocaleDateString('id-ID'),
      'Check-out': checkOutDate.toLocaleDateString('id-ID'),
      'Malam': `${nights} Malam`,
      'Meal Plan': body.hotel.mealPlan || 'Room Only',
    },
    totalAmount: calculatedTotalAmount.toFixed(2),
    currency: 'SAR',
    source: 'Web Public Checkout',
    dashboardPath: '/bookings',
  }).catch((err) => console.error('Notification error in handleHotelCheckout:', err));

  return c.json({ 
    success: true, 
    bookingId: bookingId, 
    code: bookingCode,
    message: "Hotel booking created successfully!" 
  });
}

async function handleTransportationCheckout(c: any, supabaseUser: any, body: any) {
  const clientId = await getOrCreateClient(supabaseUser.email, body.customerName, body.customerPhone);

  // Get user type for pricing
  const betterAuthUser = await db.query.user.findFirst({
    where: eq(user.email, supabaseUser.email)
  });
  const userType = betterAuthUser?.userType || 'direct';

  // Calculate total from routes
  const routes = body.routes || [];
  let totalAmount = 0;

  for (const route of routes) {
    const price = parseFloat(route.price || 0);
    totalAmount += price;
  }

  // Create transportation booking
  const newBooking = await db.insert(transportationBookings).values({
    number: await generateBookingCode("TB-WEB"),
    clientId: clientId,
    customerName: body.customerName || supabaseUser.email.split('@')[0] || "Unknown",
    customerPhone: body.customerPhone || null,
    customerEmail: supabaseUser.email,
    status: "pending",
    totalAmount: totalAmount.toFixed(2),
    currency: body.currency || "SAR",
    notes: JSON.stringify({ source: "B2C_WEB", userType: userType, routes: routes })
  }).returning({ id: transportationBookings.id, number: transportationBookings.number });

  const bookingId = newBooking[0]!.id;
  const bookingNumber = newBooking[0]!.number;

  // Create route entries
  for (const route of routes) {
    await db.insert(transportationRoutes).values({
      transportationBookingId: bookingId,
      pickupDateTime: new Date(route.pickupDateTime),
      originLocation: route.originLocation,
      destinationLocation: route.destinationLocation,
      vehicleType: route.vehicleType,
      price: route.price,
      currency: body.currency || "SAR",
      notes: route.notes || null
    });
  }

  // Create invoice
  await db.insert(transportationInvoices).values({
    number: await generateBookingCode("TINV-WEB"),
    transportationBookingId: bookingId,
    amount: totalAmount.toFixed(2),
    currency: body.currency || "SAR",
    issueDate: new Date(),
    dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    status: "draft"
  });

  // Notify admin
  notifyAdminNewBooking({
    type: 'public_transportation_checkout',
    bookingCode: bookingNumber,
    customerName: body.customerName || supabaseUser.email,
    customerPhone: body.customerPhone || null,
    customerEmail: supabaseUser.email,
    title: `Checkout Transportasi Web - ${bookingNumber}`,
    details: {
      'Jumlah Rute': `${routes.length} Rute`,
      'Rute Pertama': routes[0] ? `${routes[0].originLocation} -> ${routes[0].destinationLocation}` : '-',
      'Tipe Kendaraan': routes[0]?.vehicleType || '-',
    },
    totalAmount: totalAmount.toFixed(2),
    currency: body.currency || 'SAR',
    source: 'Web Public Checkout',
    dashboardPath: '/dashboard/admin',
  }).catch((err) => console.error('Notification error in handleTransportationCheckout:', err));

  return c.json({ 
    success: true, 
    bookingId: bookingId, 
    bookingNumber: bookingNumber,
    message: "Transportation booking created successfully!",
    userType: userType
  });
}

async function handleCustomLaCheckout(c: any, supabaseUser: any, body: any) {
  const customerName = body.namaPemesan || supabaseUser.email.split('@')[0] || "Unknown";
  const customerPhone = body.nomorPemesan || null;
  const clientId = await getOrCreateClient(supabaseUser.email, customerName, customerPhone);

  const totalAmountSAR = parseFloat(body.totals?.grandTotal || 0).toFixed(2);
  const totalPax = parseInt(body.totals?.totalPax || body.jumlahJamaah || 1);
  const checkInDate = new Date(body.tanggalKedatangan || new Date());

  let makkahHotelName = "Makkah Hotel";
  let madinahHotelName = "Madinah Hotel";

  if (body.makkahHotelId) {
    const mh = await db.query.hotels.findFirst({ where: eq(hotels.id, parseInt(body.makkahHotelId)) });
    if (mh) makkahHotelName = mh.name;
  }
  
  if (body.madinahHotelId) {
    const dh = await db.query.hotels.findFirst({ where: eq(hotels.id, parseInt(body.madinahHotelId)) });
    if (dh) madinahHotelName = dh.name;
  }

  let dynamicServicesTotal = 0;
  const dynamicHandlingDetails: Record<string, number> = {};
  const dynamicServicesList = [];

  if (body.selectedServiceIds && Array.isArray(body.selectedServiceIds) && body.selectedServiceIds.length > 0) {
    const services = await db.query.serviceMaster.findMany({
      where: inArray(serviceMaster.id, body.selectedServiceIds)
    });
    
    for (const service of services) {
      const priceNum = parseFloat(service.price);
      let calculatedPrice = priceNum;
      if (service.unitType === 'Per Pax') {
         calculatedPrice = priceNum * totalPax;
      }
      dynamicServicesTotal += calculatedPrice;
      
      dynamicHandlingDetails[service.name] = calculatedPrice;
      dynamicServicesList.push({
         id: service.id,
         name: service.name,
         category: service.category,
         calculatedPrice: calculatedPrice
      });
    }
  }

  // Map simplehotel payload to musafirinapp standard meta format so the UI renders it correctly
  const mappedMeta = {
    ...body,
    type: "custom_la",
    tanggalKedatangan: body.tanggalKedatangan,
    tanggalKeberangkatan: body.tanggalKeberangkatan,
    rooms: {
      makkah: {
        nights: parseInt(body.malamMakkah) || 0,
        quadQty: parseInt(body.kamarQuad) || 0, quadPrice: body.totals?.makkahRoomPrices?.quad || 0,
        tripleQty: parseInt(body.kamarTriple) || 0, triplePrice: body.totals?.makkahRoomPrices?.triple || 0,
        doubleQty: parseInt(body.kamarDouble) || 0, doublePrice: body.totals?.makkahRoomPrices?.double || 0,
        singleQty: parseInt(body.kamarSingle) || 0, singlePrice: body.totals?.makkahRoomPrices?.single || 0,
      },
      madinah: {
        nights: parseInt(body.malamMadinah) || 0,
        quadQty: parseInt(body.kamarQuad) || 0, quadPrice: body.totals?.madinahRoomPrices?.quad || 0,
        tripleQty: parseInt(body.kamarTriple) || 0, triplePrice: body.totals?.madinahRoomPrices?.triple || 0,
        doubleQty: parseInt(body.kamarDouble) || 0, doublePrice: body.totals?.madinahRoomPrices?.double || 0,
        singleQty: parseInt(body.kamarSingle) || 0, singlePrice: body.totals?.madinahRoomPrices?.single || 0,
      }
    },
    handlingDetails: {
      ...dynamicHandlingDetails,
      keretaCepat: body.tiketKeretaCepat ? (150 * totalPax) : 0,
    },
    totals: {
      ...body.totals,
      includeVisa: body.visaSiskopatuh,
      visaTotal: body.visaSiskopatuh ? (750 * totalPax) : 0,
    }
  };

  const newRequest = await db.transaction(async (tx) => {
    const laNumber = await generateBookingCode("CLA", tx);
    const [laReq] = await tx.insert(customLaRequests).values({
      number: laNumber,
      clientId: clientId,
      customerName: customerName,
      customerPhone: customerPhone,
      customerEmail: supabaseUser.email,
      travelName: body.namaTravel || null,
      status: "pending",
      totalAmountSAR: totalAmountSAR,
      totalPax: totalPax,
      meta: mappedMeta, 
    }).returning({ id: customLaRequests.id, number: customLaRequests.number });
    
    const laId = laReq!.id;
    const checkInDate = new Date(body.tanggalKedatangan || new Date());
    let checkoutMakkah = new Date(checkInDate);
    checkoutMakkah.setDate(checkoutMakkah.getDate() + (parseInt(body.malamMakkah) || 0));

    // Auto Create Makkah Booking
    if (body.makkahHotelId) {
      const bCode = await generateBookingCode("BKG-MKH", tx);
      const [mkhBkg] = await tx.insert(bookings).values({
        code: bCode,
        clientId: clientId,
        bookingStatus: "pending",
        hotelName: makkahHotelName,
        city: "Makkah",
        checkIn: checkInDate,
        checkOut: checkoutMakkah,
        customLaRequestId: laId,
        totalAmount: String(body.totals?.makkahHotelTotal || 0)
      }).returning();
      
      const kQuad = parseInt(body.kamarQuad)||0;
      const kTriple = parseInt(body.kamarTriple)||0;
      const kDouble = parseInt(body.kamarDouble)||0;
      const kSingle = parseInt(body.kamarSingle)||0;
      
      if (kQuad > 0) await tx.insert(bookingItems).values({ bookingId: mkhBkg!.id, roomType: 'Quad', roomCount: kQuad, unitPrice: String(body.totals?.makkahRoomPrices?.quad || 0) });
      if (kTriple > 0) await tx.insert(bookingItems).values({ bookingId: mkhBkg!.id, roomType: 'Triple', roomCount: kTriple, unitPrice: String(body.totals?.makkahRoomPrices?.triple || 0) });
      if (kDouble > 0) await tx.insert(bookingItems).values({ bookingId: mkhBkg!.id, roomType: 'Double', roomCount: kDouble, unitPrice: String(body.totals?.makkahRoomPrices?.double || 0) });
      if (kSingle > 0) await tx.insert(bookingItems).values({ bookingId: mkhBkg!.id, roomType: 'Single', roomCount: kSingle, unitPrice: String(body.totals?.makkahRoomPrices?.single || 0) });
    }

    // Auto Create Madinah Booking
    if (body.madinahHotelId) {
      let checkoutMadinah = new Date(checkoutMakkah);
      checkoutMadinah.setDate(checkoutMadinah.getDate() + (parseInt(body.malamMadinah) || 0));
      
      const bCode = await generateBookingCode("BKG-MDN", tx);
      const [mdnBkg] = await tx.insert(bookings).values({
        code: bCode,
        clientId: clientId,
        bookingStatus: "pending",
        hotelName: madinahHotelName,
        city: "Madinah",
        checkIn: checkoutMakkah,
        checkOut: checkoutMadinah,
        customLaRequestId: laId,
        totalAmount: String(body.totals?.madinahHotelTotal || 0)
      }).returning();
      
      const kQuad = parseInt(body.kamarQuad)||0;
      const kTriple = parseInt(body.kamarTriple)||0;
      const kDouble = parseInt(body.kamarDouble)||0;
      const kSingle = parseInt(body.kamarSingle)||0;

      if (kQuad > 0) await tx.insert(bookingItems).values({ bookingId: mdnBkg!.id, roomType: 'Quad', roomCount: kQuad, unitPrice: String(body.totals?.madinahRoomPrices?.quad || 0) });
      if (kTriple > 0) await tx.insert(bookingItems).values({ bookingId: mdnBkg!.id, roomType: 'Triple', roomCount: kTriple, unitPrice: String(body.totals?.madinahRoomPrices?.triple || 0) });
      if (kDouble > 0) await tx.insert(bookingItems).values({ bookingId: mdnBkg!.id, roomType: 'Double', roomCount: kDouble, unitPrice: String(body.totals?.madinahRoomPrices?.double || 0) });
      if (kSingle > 0) await tx.insert(bookingItems).values({ bookingId: mdnBkg!.id, roomType: 'Single', roomCount: kSingle, unitPrice: String(body.totals?.madinahRoomPrices?.single || 0) });
    }

    // Auto Create Transports
    if (body.selectedTransports && body.selectedTransports.length > 0) {
      const tCode = await generateBookingCode("TRP", tx);
        const [trBkg] = await tx.insert(transportationBookings).values({
          number: tCode,
          clientId: clientId,
          customerName: customerName,
          customerPhone: customerPhone,
          customerEmail: supabaseUser.email,
          status: "pending",
          customLaRequestId: laId,
          totalAmount: String(body.totals?.totalTransport || 0),
          currency: "SAR"
        }).returning();

        for (const route of body.selectedTransports) {
          let vehicleEnum = route.vehicle?.toLowerCase();
          if (!['sedan', 'staria', 'hiace', 'gmc', 'coaster', 'bus', 'hhr_train'].includes(vehicleEnum)) {
            vehicleEnum = 'bus'; 
          }
          await tx.insert(transportationRoutes).values({
            transportationBookingId: trBkg!.id,
            pickupDateTime: checkInDate,
            originLocation: route.origin || "TBD",
            destinationLocation: route.destination || "TBD",
            vehicleType: vehicleEnum as any,
            price: String(route.price || 0),
            currency: "SAR"
          });
        }
    }

    // Auto Create Visa Service Order
    if (body.visaSiskopatuh) {
      const soCode = await generateBookingCode("SO", tx);
      await tx.insert(serviceOrders).values({
        number: soCode,
        clientId: clientId,
        status: "draft",
        productType: "visa_umrah",
        customLaRequestId: laId,
        groupLeaderName: customerName,
        totalPeople: totalPax,
        unitPriceUSD: "0",
        totalPriceUSD: "0",
        totalPriceSAR: String(body.totals?.subTotalHandling || 0),
        departureDate: checkInDate,
        returnDate: new Date(body.tanggalKeberangkatan || new Date())
      });
    }

    return laReq;
  });

  // Notify admin
  notifyAdminNewBooking({
    type: 'public_custom_la_checkout',
    bookingCode: newRequest!.number,
    customerName: customerName,
    customerPhone: customerPhone,
    customerEmail: supabaseUser.email,
    title: `Checkout Custom LA - ${newRequest!.number}`,
    details: {
      'Total Jamaah': `${totalPax} Pax`,
      'Hotel Makkah': makkahHotelName,
      'Hotel Madinah': madinahHotelName,
      'Kedatangan': checkInDate.toLocaleDateString('id-ID'),
    },
    totalAmount: totalAmountSAR,
    currency: 'SAR',
    source: 'Web Store Custom LA',
    dashboardPath: '/dashboard/admin',
  }).catch((err) => console.error('Notification error in handleCustomLaCheckout:', err));

  return c.json({ 
    success: true, 
    requestId: newRequest!.id,
    requestNumber: newRequest!.number,
    message: "Custom LA Request submitted successfully!"
  });
}

async function handleTourCheckout(c: any, supabaseUser: any, body: any) {
  const tourPackageId = parseInt(String(body.tourPackageId), 10);
  const vehicleOptionId = parseInt(String(body.vehicleOptionId), 10);
  const paxCount = Math.max(1, parseInt(String(body.paxCount || 1), 10) || 1);

  if (isNaN(tourPackageId) || isNaN(vehicleOptionId) || !body.tourDate) {
    return c.json(
      { success: false, error: "Paket tour, kendaraan, dan tanggal tour wajib dipilih." },
      400
    );
  }

  const tourDate = new Date(body.tourDate);
  if (isNaN(tourDate.getTime())) {
    return c.json({ success: false, error: "Format tanggal tour tidak valid." }, 400);
  }

  const pkg = await db.query.tourPackages.findFirst({
    where: and(eq(tourPackages.id, tourPackageId), eq(tourPackages.isActive, true)),
  });
  if (!pkg) {
    return c.json({ success: false, error: "Paket tour tidak ditemukan atau tidak aktif." }, 404);
  }

  const vehicle = await db.query.tourPackageVehicles.findFirst({
    where: and(
      eq(tourPackageVehicles.id, vehicleOptionId),
      eq(tourPackageVehicles.tourPackageId, tourPackageId),
      eq(tourPackageVehicles.isActive, true)
    ),
  });
  if (!vehicle) {
    return c.json({ success: false, error: "Opsi kendaraan tidak valid untuk paket ini." }, 400);
  }

  const customerName =
    (typeof body.customerName === "string" && body.customerName.trim()) ||
    supabaseUser.email.split("@")[0] ||
    "Jamaah";
  const customerPhone = typeof body.customerPhone === "string" ? body.customerPhone.trim() || null : null;
  const clientId = await getOrCreateClient(supabaseUser.email, customerName, customerPhone || undefined);

  const betterAuthUser = await db.query.user.findFirst({
    where: eq(user.email, supabaseUser.email),
  });
  const userType = betterAuthUser?.userType || "direct";

  const useAgentVehiclePrice = userType === "agent" && Number(vehicle.agentPrice) > 0;
  const vehicleUnitPrice = Number(useAgentVehiclePrice ? vehicle.agentPrice : vehicle.sellingPrice) || 0;
  const vehicleUnitCost = Number(vehicle.costPrice) || 0;
  const vehicleMultiplier = vehicle.pricingMode === "per_pax" ? paxCount : 1;

  let totalAmount = vehicleUnitPrice * vehicleMultiplier;
  let costAmount = vehicleUnitCost * vehicleMultiplier;

  const selectedAddonsSnapshot: TourBookingSelectedAddon[] = [];
  const rawAddonIds: number[] = Array.isArray(body.selectedAddonIds)
    ? body.selectedAddonIds
        .map((id: unknown) => parseInt(String(id), 10))
        .filter((id: number) => !isNaN(id))
    : [];

  if (rawAddonIds.length > 0) {
    const dbAddons = await db.query.tourPackageAddons.findMany({
      where: and(
        eq(tourPackageAddons.tourPackageId, tourPackageId),
        eq(tourPackageAddons.isActive, true),
        inArray(tourPackageAddons.id, rawAddonIds)
      ),
    });

    for (const addon of dbAddons) {
      const useAgentAddonPrice = userType === "agent" && Number(addon.agentPrice) > 0;
      const unitPrice = Number(useAgentAddonPrice ? addon.agentPrice : addon.sellingPrice) || 0;
      const unitCost = Number(addon.costPrice) || 0;
      const qty = addon.pricingMode === "per_pax" ? paxCount : 1;
      const subtotal = unitPrice * qty;
      totalAmount += subtotal;
      costAmount += unitCost * qty;

      selectedAddonsSnapshot.push({
        id: addon.id,
        name: addon.name,
        pricingMode: addon.pricingMode,
        unitPrice,
        quantity: qty,
        subtotal,
      });
    }
  }

  const bookingNumber = await generateBookingCode("TOUR-WEB");
  const [created] = await db
    .insert(tourBookings)
    .values({
      number: bookingNumber,
      bookingType: "package",
      tourPackageId: pkg.id,
      tourTitleSnapshot: pkg.title,
      clientId,
      customerName,
      customerPhone,
      customerEmail: supabaseUser.email,
      userType,
      tourDate,
      pickupTime: typeof body.pickupTime === "string" ? body.pickupTime.trim() || null : null,
      pickupLocation: typeof body.pickupLocation === "string" ? body.pickupLocation.trim() || null : null,
      paxCount,
      vehicleOptionId: vehicle.id,
      vehicleNameSnapshot: vehicle.vehicleName,
      selectedAddons: selectedAddonsSnapshot,
      customDetails: null,
      totalAmount: totalAmount.toFixed(2),
      costAmount: costAmount.toFixed(2),
      currency: vehicle.currency || "SAR",
      status: "pending",
      paymentStatus: "unpaid",
      notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
      meta: {
        source: "B2C_WEB",
        userType,
        packageSlug: pkg.slug,
        city: pkg.city,
        vehiclePricingMode: vehicle.pricingMode,
        vehicleUnitPrice,
      },
    })
    .returning({ id: tourBookings.id, number: tourBookings.number });

  notifyAdminNewBooking({
    type: "public_tour_checkout",
    bookingCode: created!.number,
    customerName,
    customerPhone,
    customerEmail: supabaseUser.email,
    title: `Booking Paket Tour - ${pkg.title}`,
    details: {
      "Paket": pkg.title,
      "Kota": pkg.city,
      "Tanggal Tour": tourDate.toLocaleDateString("id-ID"),
      "Jam Jemput": body.pickupTime || "-",
      "Lokasi Jemput": body.pickupLocation || "-",
      "Kendaraan": vehicle.vehicleName,
      "Jumlah Peserta": `${paxCount} Pax`,
      "Add-on": selectedAddonsSnapshot.length > 0 ? selectedAddonsSnapshot.map((a) => a.name).join(", ") : "-",
    },
    totalAmount: totalAmount > 0 ? totalAmount.toFixed(2) : "Tanya Admin (0.00)",
    currency: vehicle.currency || "SAR",
    source: "Web Public Paket Tour",
    dashboardPath: `/tour-booking-detail/${created!.id}`,
  }).catch((err) => console.error("Notification error in handleTourCheckout:", err));

  return c.json({
    success: true,
    bookingId: created!.id,
    bookingNumber: created!.number,
    totalAmount: totalAmount.toFixed(2),
    currency: vehicle.currency || "SAR",
    message: "Pemesanan paket tour berhasil dikirim!",
  });
}

async function handleCustomTourCheckout(c: any, supabaseUser: any, body: any) {
  const destinations = typeof body.destinations === "string" ? body.destinations.trim() : "";
  const startCity = typeof body.startCity === "string" ? body.startCity.trim() : "";
  const paxCount = Math.max(1, parseInt(String(body.paxCount || 1), 10) || 1);

  if (!destinations || !body.tourDate) {
    return c.json(
      { success: false, error: "Destinasi tujuan dan tanggal tour wajib diisi." },
      400
    );
  }

  const tourDate = new Date(body.tourDate);
  if (isNaN(tourDate.getTime())) {
    return c.json({ success: false, error: "Format tanggal tour tidak valid." }, 400);
  }

  const customerName =
    (typeof body.customerName === "string" && body.customerName.trim()) ||
    supabaseUser.email.split("@")[0] ||
    "Jamaah";
  const customerPhone = typeof body.customerPhone === "string" ? body.customerPhone.trim() || null : null;
  const clientId = await getOrCreateClient(supabaseUser.email, customerName, customerPhone || undefined);

  const betterAuthUser = await db.query.user.findFirst({
    where: eq(user.email, supabaseUser.email),
  });
  const userType = betterAuthUser?.userType || "direct";

  const bookingNumber = await generateBookingCode("CTOUR-WEB");
  const titleSnapshot = startCity ? `Custom Tour (${startCity})` : "Custom Tour";
  const customDetails = {
    startCity: startCity || undefined,
    destinations,
    duration: typeof body.duration === "string" ? body.duration.trim() || undefined : undefined,
    preferredVehicle: typeof body.preferredVehicle === "string" ? body.preferredVehicle.trim() || undefined : undefined,
    needsMuthowif: Boolean(body.needsMuthowif),
    notes: typeof body.notes === "string" ? body.notes.trim() || undefined : undefined,
  };

  const [created] = await db
    .insert(tourBookings)
    .values({
      number: bookingNumber,
      bookingType: "custom",
      tourPackageId: null,
      tourTitleSnapshot: titleSnapshot,
      clientId,
      customerName,
      customerPhone,
      customerEmail: supabaseUser.email,
      userType,
      tourDate,
      pickupTime: typeof body.pickupTime === "string" ? body.pickupTime.trim() || null : null,
      pickupLocation: typeof body.pickupLocation === "string" ? body.pickupLocation.trim() || null : null,
      paxCount,
      vehicleOptionId: null,
      vehicleNameSnapshot: customDetails.preferredVehicle || null,
      selectedAddons: [],
      customDetails,
      totalAmount: "0.00",
      costAmount: "0.00",
      currency: "SAR",
      status: "pending",
      paymentStatus: "unpaid",
      notes: customDetails.notes || null,
      meta: {
        source: "B2C_WEB_CUSTOM_TOUR",
        userType,
      },
    })
    .returning({ id: tourBookings.id, number: tourBookings.number });

  notifyAdminNewBooking({
    type: "public_custom_tour_checkout",
    bookingCode: created!.number,
    customerName,
    customerPhone,
    customerEmail: supabaseUser.email,
    title: `Permintaan Custom Tour - ${created!.number}`,
    details: {
      "Kota Keberangkatan": startCity || "-",
      "Destinasi": destinations,
      "Tanggal Tour": tourDate.toLocaleDateString("id-ID"),
      "Durasi": customDetails.duration || "-",
      "Peserta": `${paxCount} Pax`,
      "Preferensi Armada": customDetails.preferredVehicle || "-",
      "Butuh Muthawwif": customDetails.needsMuthowif ? "Ya" : "Tidak",
    },
    totalAmount: "Menunggu Penawaran Admin",
    currency: "SAR",
    source: "Web Public Custom Tour",
    dashboardPath: `/tour-booking-detail/${created!.id}`,
  }).catch((err) => console.error("Notification error in handleCustomTourCheckout:", err));

  return c.json({
    success: true,
    bookingId: created!.id,
    bookingNumber: created!.number,
    message: "Permintaan Custom Tour berhasil dikirim! Admin kami akan segera menghubungi Anda dengan penawaran.",
  });
}

export default app;
