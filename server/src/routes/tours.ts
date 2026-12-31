import { Hono } from "hono";
import { db } from "../db";
import {
  tourPackages,
  tourPackageVehicles,
  tourPackageAddons,
  type TourItineraryStep,
} from "../db/schema";
import { eq, asc, desc, inArray } from "drizzle-orm";
import { requireAdmin } from "../middleware/auth";
import { uploadToMinio } from "../utils/pdf";

const app = new Hono();

app.use("/*", requireAdmin);

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

function toItineraryArray(val: unknown): TourItineraryStep[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item: any) => ({
      title: typeof item?.title === "string" ? item.title.trim() : "",
      description: typeof item?.description === "string" ? item.description.trim() : undefined,
      duration: typeof item?.duration === "string" ? item.duration.trim() : undefined,
    }))
    .filter((step) => step.title.length > 0);
}

function toDecimalString(val: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return "0.00";
  return num.toFixed(2);
}

// POST /api/tours/upload-image - Upload cover/gallery photo to MinIO
app.post("/upload-image", async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body.file as File | undefined;

    if (!file || typeof file === "string") {
      return c.json({ success: false, error: "File gambar tidak ditemukan." }, 400);
    }

    const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      return c.json(
        { success: false, error: "Format gambar harus JPG, PNG, atau WebP." },
        400
      );
    }

    const maxBytes = 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      return c.json(
        { success: false, error: "Ukuran gambar maksimal 5 MB." },
        400
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const fileName = `tours/${Date.now()}_${safeName}`;
    const url = await uploadToMinio(fileName, buffer, file.type);

    return c.json({ success: true, url });
  } catch (error: any) {
    console.error("Failed to upload tour image:", error);
    return c.json(
      { success: false, error: error?.message || "Gagal mengunggah gambar." },
      500
    );
  }
});

// GET /api/tours - List all tour packages with vehicles & addons
app.get("/", async (c) => {
  try {
    const { city, search, status } = c.req.query();

    const packages = await db.query.tourPackages.findMany({
      with: {
        vehicles: {
          orderBy: [asc(tourPackageVehicles.sortOrder), asc(tourPackageVehicles.id)],
        },
        addons: {
          orderBy: [asc(tourPackageAddons.sortOrder), asc(tourPackageAddons.id)],
        },
      },
      orderBy: [asc(tourPackages.sortOrder), desc(tourPackages.createdAt)],
    });

    const searchLower = (search || "").trim().toLowerCase();
    const filtered = packages.filter((pkg) => {
      if (status === "active" && !pkg.isActive) return false;
      if (status === "inactive" && pkg.isActive) return false;
      if (city && city !== "all" && pkg.city.toLowerCase() !== city.toLowerCase()) {
        return false;
      }
      if (searchLower) {
        const hay = `${pkg.title} ${pkg.slug} ${pkg.city} ${pkg.shortDescription || ""}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    return c.json({ success: true, data: filtered });
  } catch (error: any) {
    console.error("Failed to list tour packages:", error);
    return c.json({ success: false, error: "Gagal mengambil daftar paket tour." }, 500);
  }
});

// GET /api/tours/:id - Single tour package detail
app.get("/:id", async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) {
      return c.json({ success: false, error: "ID paket tour tidak valid." }, 400);
    }

    const pkg = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.id, id),
      with: {
        vehicles: {
          orderBy: [asc(tourPackageVehicles.sortOrder), asc(tourPackageVehicles.id)],
        },
        addons: {
          orderBy: [asc(tourPackageAddons.sortOrder), asc(tourPackageAddons.id)],
        },
      },
    });

    if (!pkg) {
      return c.json({ success: false, error: "Paket tour tidak ditemukan." }, 404);
    }

    return c.json({ success: true, data: pkg });
  } catch (error: any) {
    console.error("Failed to fetch tour package:", error);
    return c.json({ success: false, error: "Gagal mengambil detail paket tour." }, 500);
  }
});

// POST /api/tours - Create tour package with vehicles & addons
app.post("/", async (c) => {
  try {
    const body = await c.req.json();
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const duration = typeof body.duration === "string" ? body.duration.trim() : "";

    if (!title || !city || !duration) {
      return c.json(
        { success: false, error: "Judul paket, kota, dan durasi wajib diisi." },
        400
      );
    }

    const rawSlug = typeof body.slug === "string" && body.slug.trim() ? body.slug : title;
    const slug = slugify(rawSlug);
    if (!slug) {
      return c.json({ success: false, error: "Slug paket tidak valid." }, 400);
    }

    const existingSlug = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.slug, slug),
    });
    if (existingSlug) {
      return c.json(
        { success: false, error: `Slug "${slug}" sudah digunakan oleh paket lain.` },
        400
      );
    }

    const vehiclesInput = Array.isArray(body.vehicles) ? body.vehicles : [];
    const addonsInput = Array.isArray(body.addons) ? body.addons : [];

    const createdId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(tourPackages)
        .values({
          slug,
          title,
          shortDescription: typeof body.shortDescription === "string" ? body.shortDescription.trim() : null,
          description: typeof body.description === "string" ? body.description.trim() : null,
          city,
          category: typeof body.category === "string" && body.category.trim() ? body.category.trim() : "city_tour",
          duration,
          pickupArea: typeof body.pickupArea === "string" ? body.pickupArea.trim() : null,
          coverImageUrl: typeof body.coverImageUrl === "string" && body.coverImageUrl.trim() ? body.coverImageUrl.trim() : null,
          galleryUrls: toStringArray(body.galleryUrls),
          highlights: toStringArray(body.highlights),
          itinerary: toItineraryArray(body.itinerary),
          included: toStringArray(body.included),
          excluded: toStringArray(body.excluded),
          notes: toStringArray(body.notes),
          isFeatured: Boolean(body.isFeatured),
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
          sortOrder: Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
        })
        .returning({ id: tourPackages.id });

      const pkgId = created!.id;

      for (let i = 0; i < vehiclesInput.length; i++) {
        const v = vehiclesInput[i];
        const vName = typeof v?.vehicleName === "string" ? v.vehicleName.trim() : "";
        if (!vName) continue;
        await tx.insert(tourPackageVehicles).values({
          tourPackageId: pkgId,
          vehicleType: typeof v.vehicleType === "string" && v.vehicleType.trim() ? v.vehicleType.trim() : "other",
          vehicleName: vName,
          minPax: Math.max(1, parseInt(String(v.minPax || 1), 10) || 1),
          maxPax: Math.max(1, parseInt(String(v.maxPax || 4), 10) || 4),
          pricingMode: v.pricingMode === "per_pax" ? "per_pax" : "per_vehicle",
          costPrice: toDecimalString(v.costPrice),
          sellingPrice: toDecimalString(v.sellingPrice),
          agentPrice: toDecimalString(v.agentPrice),
          currency: typeof v.currency === "string" && v.currency.trim() ? v.currency.trim().toUpperCase() : "SAR",
          isActive: v.isActive !== undefined ? Boolean(v.isActive) : true,
          sortOrder: i,
        });
      }

      for (let i = 0; i < addonsInput.length; i++) {
        const a = addonsInput[i];
        const aName = typeof a?.name === "string" ? a.name.trim() : "";
        if (!aName) continue;
        await tx.insert(tourPackageAddons).values({
          tourPackageId: pkgId,
          name: aName,
          description: typeof a.description === "string" ? a.description.trim() : null,
          pricingMode: a.pricingMode === "per_pax" ? "per_pax" : "per_group",
          costPrice: toDecimalString(a.costPrice),
          sellingPrice: toDecimalString(a.sellingPrice),
          agentPrice: toDecimalString(a.agentPrice),
          currency: typeof a.currency === "string" && a.currency.trim() ? a.currency.trim().toUpperCase() : "SAR",
          isActive: a.isActive !== undefined ? Boolean(a.isActive) : true,
          sortOrder: i,
        });
      }

      return pkgId;
    });

    const fullPackage = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.id, createdId),
      with: {
        vehicles: { orderBy: [asc(tourPackageVehicles.sortOrder), asc(tourPackageVehicles.id)] },
        addons: { orderBy: [asc(tourPackageAddons.sortOrder), asc(tourPackageAddons.id)] },
      },
    });

    return c.json({ success: true, data: fullPackage }, 201);
  } catch (error: any) {
    console.error("Failed to create tour package:", error);
    return c.json({ success: false, error: error?.message || "Gagal membuat paket tour." }, 500);
  }
});

// PUT /api/tours/:id - Update tour package and sync vehicles & addons
app.put("/:id", async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) {
      return c.json({ success: false, error: "ID paket tour tidak valid." }, 400);
    }

    const existing = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.id, id),
      with: {
        vehicles: true,
        addons: true,
      },
    });

    if (!existing) {
      return c.json({ success: false, error: "Paket tour tidak ditemukan." }, 404);
    }

    const body = await c.req.json();
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : existing.title;
    const city = typeof body.city === "string" && body.city.trim() ? body.city.trim() : existing.city;
    const duration = typeof body.duration === "string" && body.duration.trim() ? body.duration.trim() : existing.duration;
    const slug =
      typeof body.slug === "string" && body.slug.trim()
        ? slugify(body.slug)
        : existing.slug;

    if (slug !== existing.slug) {
      const conflict = await db.query.tourPackages.findFirst({
        where: eq(tourPackages.slug, slug),
      });
      if (conflict && conflict.id !== id) {
        return c.json(
          { success: false, error: `Slug "${slug}" sudah digunakan oleh paket lain.` },
          400
        );
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(tourPackages)
        .set({
          slug,
          title,
          shortDescription:
            body.shortDescription !== undefined
              ? (typeof body.shortDescription === "string" ? body.shortDescription.trim() : null)
              : existing.shortDescription,
          description:
            body.description !== undefined
              ? (typeof body.description === "string" ? body.description.trim() : null)
              : existing.description,
          city,
          category:
            typeof body.category === "string" && body.category.trim()
              ? body.category.trim()
              : existing.category,
          duration,
          pickupArea:
            body.pickupArea !== undefined
              ? (typeof body.pickupArea === "string" ? body.pickupArea.trim() : null)
              : existing.pickupArea,
          coverImageUrl:
            body.coverImageUrl !== undefined
              ? (typeof body.coverImageUrl === "string" && body.coverImageUrl.trim() ? body.coverImageUrl.trim() : null)
              : existing.coverImageUrl,
          galleryUrls: body.galleryUrls !== undefined ? toStringArray(body.galleryUrls) : existing.galleryUrls,
          highlights: body.highlights !== undefined ? toStringArray(body.highlights) : existing.highlights,
          itinerary: body.itinerary !== undefined ? toItineraryArray(body.itinerary) : existing.itinerary,
          included: body.included !== undefined ? toStringArray(body.included) : existing.included,
          excluded: body.excluded !== undefined ? toStringArray(body.excluded) : existing.excluded,
          notes: body.notes !== undefined ? toStringArray(body.notes) : existing.notes,
          isFeatured: body.isFeatured !== undefined ? Boolean(body.isFeatured) : existing.isFeatured,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
          sortOrder:
            body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
              ? Number(body.sortOrder)
              : existing.sortOrder,
          updatedAt: new Date(),
        })
        .where(eq(tourPackages.id, id));

      // Sync vehicles (update existing by ID, insert new, delete removed)
      if (Array.isArray(body.vehicles)) {
        const existingVehicleIds = new Set(existing.vehicles.map((v) => v.id));
        const keptVehicleIds = new Set<number>();

        for (let i = 0; i < body.vehicles.length; i++) {
          const v = body.vehicles[i];
          const vName = typeof v?.vehicleName === "string" ? v.vehicleName.trim() : "";
          if (!vName) continue;

          const payload = {
            vehicleType: typeof v.vehicleType === "string" && v.vehicleType.trim() ? v.vehicleType.trim() : "other",
            vehicleName: vName,
            minPax: Math.max(1, parseInt(String(v.minPax || 1), 10) || 1),
            maxPax: Math.max(1, parseInt(String(v.maxPax || 4), 10) || 4),
            pricingMode: v.pricingMode === "per_pax" ? "per_pax" : "per_vehicle",
            costPrice: toDecimalString(v.costPrice),
            sellingPrice: toDecimalString(v.sellingPrice),
            agentPrice: toDecimalString(v.agentPrice),
            currency: typeof v.currency === "string" && v.currency.trim() ? v.currency.trim().toUpperCase() : "SAR",
            isActive: v.isActive !== undefined ? Boolean(v.isActive) : true,
            sortOrder: i,
            updatedAt: new Date(),
          };

          const vId = Number(v.id);
          if (Number.isInteger(vId) && existingVehicleIds.has(vId)) {
            keptVehicleIds.add(vId);
            await tx.update(tourPackageVehicles).set(payload).where(eq(tourPackageVehicles.id, vId));
          } else {
            await tx.insert(tourPackageVehicles).values({
              tourPackageId: id,
              ...payload,
            });
          }
        }

        const removedVehicleIds = [...existingVehicleIds].filter((vid) => !keptVehicleIds.has(vid));
        if (removedVehicleIds.length > 0) {
          await tx
            .delete(tourPackageVehicles)
            .where(inArray(tourPackageVehicles.id, removedVehicleIds));
        }
      }

      // Sync addons
      if (Array.isArray(body.addons)) {
        const existingAddonIds = new Set(existing.addons.map((a) => a.id));
        const keptAddonIds = new Set<number>();

        for (let i = 0; i < body.addons.length; i++) {
          const a = body.addons[i];
          const aName = typeof a?.name === "string" ? a.name.trim() : "";
          if (!aName) continue;

          const payload = {
            name: aName,
            description: typeof a.description === "string" ? a.description.trim() : null,
            pricingMode: a.pricingMode === "per_pax" ? "per_pax" : "per_group",
            costPrice: toDecimalString(a.costPrice),
            sellingPrice: toDecimalString(a.sellingPrice),
            agentPrice: toDecimalString(a.agentPrice),
            currency: typeof a.currency === "string" && a.currency.trim() ? a.currency.trim().toUpperCase() : "SAR",
            isActive: a.isActive !== undefined ? Boolean(a.isActive) : true,
            sortOrder: i,
            updatedAt: new Date(),
          };

          const aId = Number(a.id);
          if (Number.isInteger(aId) && existingAddonIds.has(aId)) {
            keptAddonIds.add(aId);
            await tx.update(tourPackageAddons).set(payload).where(eq(tourPackageAddons.id, aId));
          } else {
            await tx.insert(tourPackageAddons).values({
              tourPackageId: id,
              ...payload,
            });
          }
        }

        const removedAddonIds = [...existingAddonIds].filter((aid) => !keptAddonIds.has(aid));
        if (removedAddonIds.length > 0) {
          await tx
            .delete(tourPackageAddons)
            .where(inArray(tourPackageAddons.id, removedAddonIds));
        }
      }
    });

    const updated = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.id, id),
      with: {
        vehicles: { orderBy: [asc(tourPackageVehicles.sortOrder), asc(tourPackageVehicles.id)] },
        addons: { orderBy: [asc(tourPackageAddons.sortOrder), asc(tourPackageAddons.id)] },
      },
    });

    return c.json({ success: true, data: updated });
  } catch (error: any) {
    console.error("Failed to update tour package:", error);
    return c.json({ success: false, error: error?.message || "Gagal memperbarui paket tour." }, 500);
  }
});

// DELETE /api/tours/:id - Soft delete (set isActive = false)
app.delete("/:id", async (c) => {
  try {
    const id = parseInt(c.req.param("id"), 10);
    if (isNaN(id)) {
      return c.json({ success: false, error: "ID paket tour tidak valid." }, 400);
    }

    const existing = await db.query.tourPackages.findFirst({
      where: eq(tourPackages.id, id),
    });
    if (!existing) {
      return c.json({ success: false, error: "Paket tour tidak ditemukan." }, 404);
    }

    await db
      .update(tourPackages)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(tourPackages.id, id));

    return c.json({ success: true, message: "Paket tour dinonaktifkan." });
  } catch (error: any) {
    console.error("Failed to deactivate tour package:", error);
    return c.json({ success: false, error: "Gagal menonaktifkan paket tour." }, 500);
  }
});

export default app;
