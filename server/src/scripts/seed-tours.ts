import { db } from "../db";
import { ensureTablesExist } from "../db/bootstrap";
import {
  tourPackages,
  tourPackageVehicles,
  tourPackageAddons,
  type TourItineraryStep,
} from "../db/schema";
import { eq } from "drizzle-orm";

interface SeedTourInput {
  slug: string;
  title: string;
  shortDescription: string;
  description: string;
  city: string;
  category: string;
  duration: string;
  pickupArea: string;
  highlights: string[];
  itinerary: TourItineraryStep[];
  included: string[];
  excluded: string[];
  notes: string[];
  isFeatured: boolean;
  sortOrder: number;
  vehicles: Array<{
    vehicleType: string;
    vehicleName: string;
    minPax: number;
    maxPax: number;
    pricingMode: "per_vehicle" | "per_pax";
  }>;
  addons: Array<{
    name: string;
    description: string;
    pricingMode: "per_group" | "per_pax";
  }>;
}

const STANDARD_VEHICLES: SeedTourInput["vehicles"] = [
  { vehicleType: "sedan", vehicleName: "Sedan / Toyota Camry", minPax: 1, maxPax: 3, pricingMode: "per_vehicle" },
  { vehicleType: "staria", vehicleName: "Hyundai Staria / GMC Yukon", minPax: 4, maxPax: 7, pricingMode: "per_vehicle" },
  { vehicleType: "hiace", vehicleName: "Toyota Hiace", minPax: 8, maxPax: 14, pricingMode: "per_vehicle" },
  { vehicleType: "coaster", vehicleName: "Toyota Coaster / Bus", minPax: 15, maxPax: 30, pricingMode: "per_vehicle" },
];

const SEED_TOURS: SeedTourInput[] = [
  {
    slug: "city-tour-makkah",
    title: "City Tour Makkah",
    shortDescription: "Ziarah situs bersejarah di sekitar Makkah seperti Jabal Tsur, Padang Arafah, Jabal Rahmah, Muzdalifah, Mina, dan Jabal Nur.",
    description:
      "Program ziarah setengah hari di Kota Makkah dengan armada privat ber-AC dan penjemputan langsung dari lobi hotel. Rute disusun agar jamaah dapat mengunjungi situs-situs utama sejarah Islam dengan tempo yang nyaman dan teratur.",
    city: "Makkah",
    category: "city_tour",
    duration: "4 - 5 Jam (Half Day)",
    pickupArea: "Hotel Area Makkah",
    highlights: [
      "Jabal Tsur & Padang Arafah",
      "Jabal Rahmah",
      "Muzdalifah & Mina (Jamarat)",
      "Melewati Jabal Nur & Gua Hira",
    ],
    itinerary: [
      { title: "Penjemputan di Hotel Makkah", description: "Driver menjemput rombongan di lobi hotel sesuai jam yang disepakati.", duration: "15 menit" },
      { title: "Jabal Tsur", description: "Berhenti sejenak untuk foto dan menyimak kisah hijrah Rasulullah SAW.", duration: "30 menit" },
      { title: "Padang Arafah & Jabal Rahmah", description: "Kunjungan ke kawasan Arafah dan Jabal Rahmah.", duration: "45 menit" },
      { title: "Muzdalifah & Mina", description: "Melintasi kawasan mabit Muzdalifah, tenda Mina, dan area Jamarat.", duration: "40 menit" },
      { title: "Jabal Nur & Kembali ke Hotel", description: "Melewati Jabal Nur (Gua Hira) lalu diantar kembali ke hotel Makkah.", duration: "45 menit" },
    ],
    included: [
      "Armada privat ber-AC sesuai pilihan kendaraan",
      "Driver berpengalaman di area Makkah",
      "BBM, parkir, dan biaya tol rute tour",
      "Penjemputan & pengantaran langsung ke hotel Makkah",
      "Air mineral kemasan selama perjalanan",
    ],
    excluded: [
      "Makan siang / makan malam & konsumsi pribadi",
      "Jasa Muthawwif / Tour Guide (tersedia sebagai add-on)",
      "Tiket masuk objek wisata berbayar di luar rute standar",
      "Tipping driver (sukarela)",
      "Pengeluaran pribadi & penambahan durasi di luar jadwal",
    ],
    notes: [
      "Disarankan berangkat pagi pukul 07.00 WAS untuk menghindari terik matahari dan kepadatan lalu lintas.",
      "Jadwal dapat disesuaikan dengan waktu shalat jamaah di Masjidil Haram.",
      "Harga dapat berubah pada periode puncak (Ramadhan dan Musim Haji).",
    ],
    isFeatured: true,
    sortOrder: 1,
    vehicles: STANDARD_VEHICLES,
    addons: [
      { name: "Muthawwif / Pembimbing Ziarah Berbahasa Indonesia", description: "Pendampingan dan penjelasan sejarah di setiap titik ziarah.", pricingMode: "per_group" },
      { name: "Paket Snack Box", description: "Camilan ringan dan minuman tambahan per peserta.", pricingMode: "per_pax" },
    ],
  },
  {
    slug: "city-tour-madinah",
    title: "City Tour Madinah",
    shortDescription: "Ziarah Masjid Quba, Kebun Kurma, Jabal Uhud, Masjid Qiblatain, dan kawasan Khandaq di Kota Madinah.",
    description:
      "Jelajahi tempat-tempat bersejarah di Madinah Al-Munawwarah mulai dari Masjid Quba hingga Jabal Uhud dengan kendaraan privat yang nyaman. Cocok untuk keluarga, rombongan kecil, maupun grup travel.",
    city: "Madinah",
    category: "city_tour",
    duration: "4 - 5 Jam (Half Day)",
    pickupArea: "Hotel Area Madinah",
    highlights: [
      "Shalat sunnah di Masjid Quba",
      "Kunjungan ke Kebun Kurma Madinah",
      "Ziarah Jabal Uhud & Makam Syuhada Uhud",
      "Masjid Qiblatain & kawasan Khandaq",
    ],
    itinerary: [
      { title: "Penjemputan di Hotel Madinah", description: "Jamaah disarankan sudah berwudhu dari hotel untuk keutamaan shalat di Masjid Quba.", duration: "15 menit" },
      { title: "Masjid Quba", description: "Shalat sunnah dua rakaat di masjid pertama yang dibangun dalam sejarah Islam.", duration: "45 menit" },
      { title: "Kebun Kurma Madinah", description: "Melihat kebun kurma dan kesempatan berbelanja kurma segar langsung dari kebun.", duration: "45 menit" },
      { title: "Jabal Uhud & Makam Syuhada", description: "Ziarah ke lokasi Perang Uhud dan Bukit Rumat.", duration: "45 menit" },
      { title: "Masjid Qiblatain & Khandaq", description: "Melintasi Masjid Qiblatain dan kawasan Masjid Tujuh sebelum kembali ke hotel.", duration: "45 menit" },
    ],
    included: [
      "Armada privat ber-AC sesuai pilihan kendaraan",
      "Driver berpengalaman di area Madinah",
      "BBM dan biaya parkir di setiap titik ziarah",
      "Penjemputan & pengantaran langsung ke hotel Madinah",
      "Air mineral kemasan selama perjalanan",
    ],
    excluded: [
      "Belanja pribadi di Kebun Kurma",
      "Makan siang & minuman di luar paket",
      "Jasa Muthawwif / Pembimbing Ziarah (tersedia sebagai add-on)",
      "Tipping driver (sukarela)",
    ],
    notes: [
      "Disarankan mengambil wudhu dari hotel sebelum berangkat ke Masjid Quba.",
      "Durasi kunjungan di Kebun Kurma dapat disesuaikan dengan kebutuhan rombongan.",
    ],
    isFeatured: true,
    sortOrder: 2,
    vehicles: STANDARD_VEHICLES,
    addons: [
      { name: "Muthawwif / Pembimbing Ziarah Berbahasa Indonesia", description: "Pembimbing berbahasa Indonesia selama rangkaian ziarah Madinah.", pricingMode: "per_group" },
      { name: "Kunjungan Museum As-Sirah / Al-Amoudi", description: "Penambahan waktu tunggu kendaraan untuk kunjungan museum (tidak termasuk tiket masuk).", pricingMode: "per_group" },
    ],
  },
  {
    slug: "tour-badr",
    title: "Tour Badr",
    shortDescription: "Perjalanan ziarah dari Madinah menuju kawasan bersejarah Perang Badar, Makam Syuhada Badar, dan Masjid Al-Arish.",
    description:
      "Perjalanan ziarah penuh hikmah menuju Kota Badr yang berjarak sekitar 150 km dari Madinah. Jamaah mengunjungi lokasi bersejarah Perang Badar Kubra, Makam Syuhada Badar, dan Masjid Al-Arish dengan kendaraan jarak jauh yang nyaman.",
    city: "Madinah",
    category: "ziarah",
    duration: "6 - 8 Jam",
    pickupArea: "Hotel Area Madinah",
    highlights: [
      "Lokasi bersejarah Perang Badar Kubra",
      "Ziarah Makam Syuhada Badar",
      "Masjid Al-Arish",
      "Bukit Malaikat (Jabal Malaikah)",
    ],
    itinerary: [
      { title: "Berangkat dari Hotel Madinah", description: "Penjemputan pagi dari hotel Madinah menuju Kota Badr via jalan tol.", duration: "2 jam" },
      { title: "Makam Syuhada Badar", description: "Ziarah dan doa di kawasan Makam 14 Syuhada Badar.", duration: "45 menit" },
      { title: "Masjid Al-Arish & Jabal Malaikah", description: "Mengunjungi Masjid Al-Arish dan melihat kawasan Jabal Malaikah.", duration: "1 jam" },
      { title: "Istirahat & Makan Siang (Opsional)", description: "Waktu istirahat shalat dan makan siang sebelum perjalanan pulang.", duration: "1 jam" },
      { title: "Kembali ke Hotel Madinah", description: "Perjalanan kembali menuju hotel di Madinah.", duration: "2 jam" },
    ],
    included: [
      "Armada privat ber-AC jarak jauh sesuai pilihan kendaraan",
      "Driver berpengalaman rute Madinah - Badr PP",
      "BBM, tol, dan parkir sepanjang perjalanan",
      "Air mineral selama perjalanan",
    ],
    excluded: [
      "Makan siang dan konsumsi pribadi selama perjalanan",
      "Jasa Muthawwif / Ustadz pembimbing (tersedia sebagai add-on)",
      "Tipping driver (sukarela)",
      "Pengeluaran pribadi di luar jadwal tour",
    ],
    notes: [
      "Waktu berangkat ideal pukul 07.00 - 08.00 WAS dari Madinah.",
      "Gunakan pakaian dan alas kaki yang nyaman untuk berjalan di area terbuka.",
    ],
    isFeatured: false,
    sortOrder: 3,
    vehicles: STANDARD_VEHICLES,
    addons: [
      { name: "Muthawwif / Ustadz Pembimbing Sejarah Badar", description: "Penjelasan lengkap kronologi sejarah Perang Badar.", pricingMode: "per_group" },
      { name: "Paket Makan Siang Khas Arab", description: "Makan siang nasi mandi / kabsah untuk peserta.", pricingMode: "per_pax" },
    ],
  },
  {
    slug: "tour-al-ula",
    title: "Tour Al Ula",
    shortDescription: "Day trip dari Madinah menuju Al Ula: Elephant Rock, Al Ula Old Town, area Maraya, dan kawasan heritage Hegra.",
    description:
      "Perjalanan seharian penuh dari Madinah menuju Al Ula untuk menikmati lanskap gurun bebatuan ikonik, kota tua Al Ula Old Town, Elephant Rock, serta kawasan cagar budaya Nabatean.",
    city: "Al Ula",
    category: "heritage",
    duration: "Full Day (12 - 14 Jam)",
    pickupArea: "Hotel Area Madinah",
    highlights: [
      "Elephant Rock (Jabal Al-Fil)",
      "Al Ula Old Town",
      "Area foto Maraya Concert Hall (sesuai akses izin)",
      "Kawasan Hegra (Madain Saleh)",
    ],
    itinerary: [
      { title: "Berangkat Pagi dari Madinah", description: "Penjemputan dini hari/pagi dari hotel Madinah menuju Al Ula (sekitar 3,5 - 4 jam perjalanan).", duration: "4 jam" },
      { title: "Al Ula Old Town", description: "Menjelajahi kawasan kota tua bata lumpur, pasar kerajinan, dan kafe lokal.", duration: "2 jam" },
      { title: "Kawasan Hegra / Dadan (Opsional Tiket Resmi)", description: "Kunjungan ke titik wisata sejarah sesuai tiket resmi Experience AlUla yang dipesan.", duration: "2,5 jam" },
      { title: "Elephant Rock (Jabal Al-Fil)", description: "Menikmati formasi batu gajah ikonik di sore hari sebelum kembali.", duration: "1,5 jam" },
      { title: "Perjalanan Pulang ke Madinah", description: "Kembali menuju hotel di Madinah.", duration: "4 jam" },
    ],
    included: [
      "Armada privat ber-AC jarak jauh Madinah - Al Ula PP",
      "Driver profesional rute luar kota",
      "BBM dan biaya parkir area umum Al Ula",
      "Air mineral selama perjalanan",
    ],
    excluded: [
      "Tiket resmi Hegra / Dadan / Maraya dari Experience AlUla (dipesan terpisah atau via add-on)",
      "Makan siang, makan malam, dan konsumsi di kafe Al Ula",
      "Pemandu wisata lokal bersertifikat (tersedia sebagai add-on)",
      "Akomodasi menginap jika ingin diperpanjang lebih dari 1 hari",
      "Tipping driver (sukarela)",
    ],
    notes: [
      "Tiket masuk Hegra dan Maraya mengikuti kuota resmi Experience AlUla dan perlu konfirmasi minimal H-5.",
      "Disarankan membawa kacamata hitam, topi, dan jaket tipis untuk suhu sore/malam gurun.",
    ],
    isFeatured: true,
    sortOrder: 4,
    vehicles: STANDARD_VEHICLES,
    addons: [
      { name: "Pendamping / Tour Leader Berbahasa Indonesia", description: "Pendamping perjalanan pulang-pergi Madinah - Al Ula.", pricingMode: "per_group" },
      { name: "Bantuan Reservasi Tiket Hegra (Estimasi)", description: "Koordinasi pemesanan tiket resmi Experience AlUla (harga mengikuti tarif resmi).", pricingMode: "per_pax" },
    ],
  },
  {
    slug: "city-tour-thaif",
    title: "City Tour Thaif",
    shortDescription: "Wisata sejuk pegunungan Thaif dari Makkah: Masjid Abdullah bin Abbas, pabrik parfum mawar, Pasar Buah, dan area Telefric.",
    description:
      "Nikmati udara sejuk kota pegunungan Thaif yang berada di ketinggian sekitar 1.800 mdpl. Perjalanan pulang-pergi dari Makkah melalui jalan pegunungan Al-Hada yang indah, mengunjungi situs sejarah sahabat, kebun mawar, dan kuliner khas Thaif.",
    city: "Thaif",
    category: "day_trip",
    duration: "Full Day (8 - 10 Jam)",
    pickupArea: "Hotel Area Makkah",
    highlights: [
      "Jalan pegunungan Al-Hada",
      "Masjid Abdullah bin Abbas & Masjid Addas",
      "Pabrik & perkebunan parfum mawar Thaif",
      "Pasar Buah segar & area Kereta Gantung Telefric",
    ],
    itinerary: [
      { title: "Berangkat dari Hotel Makkah", description: "Penjemputan pagi menuju Thaif melalui rute pegunungan Al-Hada.", duration: "1,5 jam" },
      { title: "Masjid Abdullah bin Abbas & Masjid Addas", description: "Mengunjungi masjid bersejarah dan mengenang perjalanan dakwah Rasulullah SAW ke Thaif.", duration: "1,5 jam" },
      { title: "Pabrik Parfum Mawar & Pasar Buah", description: "Melihat proses penyulingan air mawar asli Thaif dan berbelanja buah lokal.", duration: "1,5 jam" },
      { title: "Makan Siang & Kawasan Al-Hada / Telefric", description: "Waktu bebas makan siang dan kesempatan mencoba kereta gantung Telefric (opsional).", duration: "2,5 jam" },
      { title: "Kembali ke Hotel Makkah", description: "Perjalanan turun menuju Makkah dan pengantaran ke hotel.", duration: "1,5 jam" },
    ],
    included: [
      "Armada privat ber-AC rute Makkah - Thaif PP",
      "Driver berpengalaman jalur pegunungan Al-Hada",
      "BBM dan biaya parkir di setiap destinasi",
      "Penjemputan & pengantaran hotel Makkah",
      "Air mineral selama perjalanan",
    ],
    excluded: [
      "Tiket Kereta Gantung Telefric Al-Hada",
      "Makan siang (nasi mandi / kuliner lokal) dan belanja pribadi",
      "Jasa Muthawwif / Tour Guide (tersedia sebagai add-on)",
      "Tipping driver (sukarela)",
    ],
    notes: [
      "Suhu di Thaif lebih sejuk dibanding Makkah, disarankan membawa jaket tipis terutama di sore hari.",
      "Operasional kereta gantung Telefric mengikuti jadwal dan kondisi cuaca setempat.",
    ],
    isFeatured: true,
    sortOrder: 5,
    vehicles: STANDARD_VEHICLES,
    addons: [
      { name: "Muthawwif / Tour Guide Berbahasa Indonesia", description: "Pendampingan dan kisah sejarah dakwah Thaif.", pricingMode: "per_group" },
      { name: "Paket Makan Siang Nasi Mandi Thaif", description: "Makan siang bersama di restoran lokal pilihan.", pricingMode: "per_pax" },
    ],
  },
  {
    slug: "tour-khandamah",
    title: "Tour Jabal Khandamah",
    shortDescription: "Wisata panorama senja/malam dari puncak Jabal Khandamah menghadap langsung ke Masjidil Haram dan Zamzam Tower.",
    description:
      "Program singkat eksklusif menikmati pemandangan kota Makkah dan kemegahan Masjidil Haram dari ketinggian Jabal Khandamah. Waktu terbaik dilakukan menjelang Maghrib hingga malam hari dengan kendaraan khusus yang mampu menanjak ke area pandang.",
    city: "Makkah",
    category: "ziarah",
    duration: "3 - 4 Jam (Sore / Malam)",
    pickupArea: "Hotel Area Makkah",
    highlights: [
      "Panorama 360 derajat Kota Makkah dari ketinggian",
      "View langsung Masjidil Haram & Clock Tower",
      "Momen sunset & suasana malam Makkah",
      "Sesi foto & santai bersama rombongan",
    ],
    itinerary: [
      { title: "Penjemputan di Hotel Makkah", description: "Penjemputan sore hari sekitar pukul 16.00 - 16.30 WAS dari lobi hotel.", duration: "20 menit" },
      { title: "Perjalanan Menuju Puncak Jabal Khandamah", description: "Melintasi jalur menanjak menuju titik pandang utama Jabal Khandamah.", duration: "30 menit" },
      { title: "Menikmati Sunset & View Masjidil Haram", description: "Waktu bebas menikmati panorama senja, adzan Maghrib dari kejauhan, dan berfoto.", duration: "1,5 - 2 jam" },
      { title: "Kembali ke Hotel Makkah", description: "Pengantaran kembali ke hotel di area Makkah.", duration: "30 menit" },
    ],
    included: [
      "Armada privat ber-AC sesuai kapasitas rombongan",
      "Driver berpengalaman rute tanjakan Jabal Khandamah",
      "BBM dan biaya parkir",
      "Penjemputan & pengantaran hotel Makkah",
      "Air mineral kemasan",
    ],
    excluded: [
      "Kopi, teh, dan jajanan lokal di area puncak",
      "Jasa fotografer atau dokumentasi profesional",
      "Jasa Muthawwif / pendamping (tersedia sebagai add-on)",
      "Tipping driver (sukarela)",
    ],
    notes: [
      "Akses kendaraan besar (bus) terbatas di area puncak; rombongan besar akan menggunakan kendaraan transfer kecil.",
      "Gunakan alas kaki yang tidak licin karena permukaan area pandang berbatu.",
    ],
    isFeatured: false,
    sortOrder: 6,
    vehicles: [
      { vehicleType: "sedan", vehicleName: "Sedan / Toyota Camry", minPax: 1, maxPax: 3, pricingMode: "per_vehicle" },
      { vehicleType: "suv", vehicleName: "SUV 4x4 / GMC / Fortuner", minPax: 4, maxPax: 7, pricingMode: "per_vehicle" },
      { vehicleType: "hiace", vehicleName: "Toyota Hiace (Transfer Rombongan)", minPax: 8, maxPax: 14, pricingMode: "per_vehicle" },
    ],
    addons: [
      { name: "Paket Teh Arab & Kurma di Puncak", description: "Sajian teh hangat dan kurma untuk dinikmati bersama saat senja.", pricingMode: "per_pax" },
      { name: "Pendamping Lokal Berbahasa Indonesia", description: "Pendamping untuk membantu koordinasi lokasi dan sesi foto.", pricingMode: "per_group" },
    ],
  },
];

async function seedTours() {
  console.log("[Seed Tours] Ensuring database tables exist...");
  await ensureTablesExist();

  let createdCount = 0;
  let skippedCount = 0;

  for (const item of SEED_TOURS) {
    const existing = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.slug, item.slug),
    });

    if (existing) {
      console.log(`[Seed Tours] Skip existing package: ${item.slug}`);
      skippedCount++;
      continue;
    }

    await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(tourPackages)
        .values({
          slug: item.slug,
          title: item.title,
          shortDescription: item.shortDescription,
          description: item.description,
          city: item.city,
          category: item.category,
          duration: item.duration,
          pickupArea: item.pickupArea,
          coverImageUrl: null,
          galleryUrls: [],
          highlights: item.highlights,
          itinerary: item.itinerary,
          included: item.included,
          excluded: item.excluded,
          notes: item.notes,
          isFeatured: item.isFeatured,
          isActive: true,
          sortOrder: item.sortOrder,
        })
        .returning({ id: tourPackages.id });

      const packageId = created!.id;

      for (let i = 0; i < item.vehicles.length; i++) {
        const v = item.vehicles[i]!;
        await tx.insert(tourPackageVehicles).values({
          tourPackageId: packageId,
          vehicleType: v.vehicleType,
          vehicleName: v.vehicleName,
          minPax: v.minPax,
          maxPax: v.maxPax,
          pricingMode: v.pricingMode,
          costPrice: "0.00",
          sellingPrice: "0.00",
          agentPrice: "0.00",
          currency: "SAR",
          isActive: true,
          sortOrder: i,
        });
      }

      for (let i = 0; i < item.addons.length; i++) {
        const a = item.addons[i]!;
        await tx.insert(tourPackageAddons).values({
          tourPackageId: packageId,
          name: a.name,
          description: a.description,
          pricingMode: a.pricingMode,
          costPrice: "0.00",
          sellingPrice: "0.00",
          agentPrice: "0.00",
          currency: "SAR",
          isActive: true,
          sortOrder: i,
        });
      }
    });

    console.log(`[Seed Tours] Created package: ${item.slug}`);
    createdCount++;
  }

  console.log(`[Seed Tours] Done! Created: ${createdCount}, Skipped: ${skippedCount}`);
  process.exit(0);
}

seedTours().catch((err) => {
  console.error("[Seed Tours] Failed:", err);
  process.exit(1);
});
