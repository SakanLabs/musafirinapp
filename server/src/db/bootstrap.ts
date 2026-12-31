import { client } from './index';

export async function ensureTablesExist() {
  try {
    // 1. Enums
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'invoice_status') THEN
          CREATE TYPE invoice_status AS ENUM ('draft', 'sent', 'paid', 'pending', 'overdue', 'cancelled');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'deposit_transaction_status') THEN
          CREATE TYPE deposit_transaction_status AS ENUM ('pending', 'completed', 'failed', 'cancelled');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'custom_la_expense_status') THEN
          CREATE TYPE custom_la_expense_status AS ENUM ('pending', 'paid', 'cancelled');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'agent_request_service_type') THEN
          CREATE TYPE agent_request_service_type AS ENUM ('hotel', 'transportation', 'muthowif', 'visa', 'siskopatuh', 'custom_la');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'agent_request_status') THEN
          CREATE TYPE agent_request_status AS ENUM ('draft', 'submitted', 'need_more_info', 'in_review', 'quoted', 'quote_revision_requested', 'quote_accepted', 'invoiced', 'payment_uploaded', 'paid', 'voucher_issued', 'completed', 'cancelled', 'rejected');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'muthowif_booking_event') THEN
          CREATE TYPE muthowif_booking_event AS ENUM ('Umrah', 'Makkah City Tour', 'Madinah City Tour');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'muthowif_booking_status') THEN
          CREATE TYPE muthowif_booking_status AS ENUM ('pending', 'confirmed', 'completed', 'cancelled');
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'service_order_product') THEN
          ALTER TYPE service_order_product ADD VALUE IF NOT EXISTS 'visa_siskopatuh';
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vehicle_type') THEN
          ALTER TYPE vehicle_type ADD VALUE IF NOT EXISTS 'hhr_train';
        END IF;
      END $$;
    `;
    await client`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'transportation_routes') THEN
          ALTER TABLE transportation_routes ADD COLUMN IF NOT EXISTS meta JSONB;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'transportation_bookings') THEN
          ALTER TABLE transportation_bookings ADD COLUMN IF NOT EXISTS meta JSONB;
        END IF;
      END $$;
    `;

    await client`
      CREATE TABLE IF NOT EXISTS document_sequences (
        scope VARCHAR(100) PRIMARY KEY,
        last_value INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS refunds (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        direction VARCHAR(30) NOT NULL DEFAULT 'to_customer',
        service_type VARCHAR(40) NOT NULL DEFAULT 'hotel',
        reference_id INTEGER,
        reference_number VARCHAR(100),
        client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        agent_name VARCHAR(255),
        guest_name VARCHAR(255) NOT NULL,
        vendor_name VARCHAR(255),
        refund_type VARCHAR(20) NOT NULL DEFAULT 'full',
        reason TEXT NOT NULL,
        original_paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        deduction_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        refund_amount NUMERIC(12, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        exchange_rate NUMERIC(12, 2),
        idr_amount NUMERIC(14, 2),
        method VARCHAR(30) NOT NULL DEFAULT 'bank_transfer',
        bank_name VARCHAR(120),
        bank_account_number VARCHAR(100),
        bank_account_name VARCHAR(255),
        transfer_reference VARCHAR(120),
        status VARCHAR(30) NOT NULL DEFAULT 'requested',
        vendor_refund_status VARCHAR(30) NOT NULL DEFAULT 'not_applicable',
        vendor_refund_amount NUMERIC(12, 2),
        requested_by VARCHAR(255),
        processed_by VARCHAR(255),
        refunded_at TIMESTAMP,
        notes TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS vendor_deposits (
        id SERIAL PRIMARY KEY,
        vendor_name VARCHAR(255) NOT NULL,
        vendor_type VARCHAR(50) NOT NULL DEFAULT 'supplier',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        current_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
        total_credited NUMERIC(12, 2) NOT NULL DEFAULT 0,
        total_used NUMERIC(12, 2) NOT NULL DEFAULT 0,
        notes TEXT,
        last_transaction_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS vendor_deposit_transactions (
        id SERIAL PRIMARY KEY,
        vendor_deposit_id INTEGER NOT NULL REFERENCES vendor_deposits(id) ON DELETE CASCADE,
        type VARCHAR(30) NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        balance_before NUMERIC(12, 2) NOT NULL,
        balance_after NUMERIC(12, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        reference_number VARCHAR(100),
        description TEXT,
        processed_by VARCHAR(255),
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // 2. manual_invoices
    await client`
      CREATE TABLE IF NOT EXISTS manual_invoices (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        client_name VARCHAR(255) NOT NULL,
        client_email VARCHAR(255),
        client_phone VARCHAR(50),
        client_address TEXT,
        title VARCHAR(255),
        amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        due_date TIMESTAMP NOT NULL,
        status invoice_status NOT NULL DEFAULT 'draft',
        items JSONB NOT NULL,
        notes TEXT,
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      ALTER TABLE manual_invoices ADD COLUMN IF NOT EXISTS meta JSONB;
    `;

    // 2b. manual_invoice_payments
    await client`
      CREATE TABLE IF NOT EXISTS manual_invoice_payments (
        id SERIAL PRIMARY KEY,
        manual_invoice_id INTEGER NOT NULL REFERENCES manual_invoices(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        method VARCHAR(50),
        reference_number VARCHAR(100),
        paid_at TIMESTAMP NOT NULL DEFAULT NOW(),
        status deposit_transaction_status NOT NULL DEFAULT 'completed',
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // 2c. manual_invoice_receipts
    await client`
      CREATE TABLE IF NOT EXISTS manual_invoice_receipts (
        id SERIAL PRIMARY KEY,
        manual_invoice_id INTEGER NOT NULL REFERENCES manual_invoices(id) ON DELETE CASCADE,
        payment_id INTEGER REFERENCES manual_invoice_payments(id) ON DELETE SET NULL,
        number VARCHAR(50) NOT NULL UNIQUE,
        total_amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL,
        balance_due NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        payer_name VARCHAR(255) NOT NULL,
        payer_email VARCHAR(255),
        payer_phone VARCHAR(50),
        payer_address TEXT,
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // 3. custom_la_expenses
    await client`
      CREATE TABLE IF NOT EXISTS custom_la_expenses (
        id SERIAL PRIMARY KEY,
        custom_la_request_id INTEGER NOT NULL REFERENCES custom_la_requests(id) ON DELETE CASCADE,
        category VARCHAR(100) NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        description TEXT,
        amount NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        payment_date TIMESTAMP,
        payment_method VARCHAR(50),
        reference_number VARCHAR(100),
        notes TEXT,
        status custom_la_expense_status NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // 4. agent_requests and agent_request_invoices
    await client`
      CREATE TABLE IF NOT EXISTS agent_company_profiles (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE,
        company_name VARCHAR(255) NOT NULL,
        company_phone VARCHAR(50),
        company_email VARCHAR(255),
        company_address TEXT,
        city VARCHAR(100),
        province VARCHAR(100),
        country VARCHAR(100) DEFAULT 'Indonesia',
        logo_url TEXT,
        license_number VARCHAR(100),
        notes TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS agent_requests (
        id SERIAL PRIMARY KEY,
        request_number VARCHAR(50) NOT NULL UNIQUE,
        agent_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        service_type agent_request_service_type NOT NULL,
        status agent_request_status NOT NULL DEFAULT 'draft',
        title VARCHAR(255) NOT NULL,
        description TEXT,
        meta JSONB,
        quotation_data JSONB,
        quotation_notes TEXT,
        agent_quotation_response TEXT,
        total_amount NUMERIC(10, 2),
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        linked_booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
        linked_transport_id INTEGER REFERENCES transportation_bookings(id) ON DELETE SET NULL,
        linked_service_order_id INTEGER REFERENCES service_orders(id) ON DELETE SET NULL,
        linked_muthowif_booking_id INTEGER,
        linked_custom_la_id INTEGER REFERENCES custom_la_requests(id) ON DELETE SET NULL,
        assigned_admin_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
        payment_proof_url TEXT,
        payment_proof_uploaded_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS agent_request_invoices (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        agent_request_id INTEGER NOT NULL REFERENCES agent_requests(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL,
        due_date TIMESTAMP NOT NULL,
        status invoice_status NOT NULL DEFAULT 'draft',
        pdf_url TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS agent_request_timeline (
        id SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES agent_requests(id) ON DELETE CASCADE,
        event_type VARCHAR(50) NOT NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        actor_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
        actor_role VARCHAR(20) NOT NULL,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS agent_notifications (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
        request_id INTEGER REFERENCES agent_requests(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        type VARCHAR(50) NOT NULL,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // 5. muthowif tables
    await client`
      CREATE TABLE IF NOT EXISTS muthowif_bookings (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        guest_name VARCHAR(255) NOT NULL,
        date_time TIMESTAMP NOT NULL,
        events JSONB NOT NULL,
        total_pax INTEGER NOT NULL,
        meeting_point VARCHAR(255) NOT NULL,
        status muthowif_booking_status NOT NULL DEFAULT 'pending',
        total_amount NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        assigned_muthowif_id INTEGER REFERENCES muthowifs(id) ON DELETE SET NULL,
        notes TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS muthowif_invoices (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        muthowif_booking_id INTEGER NOT NULL REFERENCES muthowif_bookings(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL,
        due_date TIMESTAMP NOT NULL,
        status invoice_status NOT NULL DEFAULT 'draft',
        pdf_url TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS muthowif_invoice_payments (
        id SERIAL PRIMARY KEY,
        invoice_id INTEGER NOT NULL REFERENCES muthowif_invoices(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        method VARCHAR(50),
        reference_number VARCHAR(100),
        paid_at TIMESTAMP NOT NULL,
        status deposit_transaction_status NOT NULL DEFAULT 'completed',
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS muthowif_receipts (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        muthowif_booking_id INTEGER NOT NULL REFERENCES muthowif_bookings(id) ON DELETE CASCADE,
        muthowif_invoice_id INTEGER REFERENCES muthowif_invoices(id) ON DELETE SET NULL,
        total_amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL,
        balance_due NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        payer_name VARCHAR(255) NOT NULL,
        payer_email VARCHAR(255),
        payer_phone VARCHAR(50),
        payer_address TEXT,
        bank_name VARCHAR(255),
        bank_country VARCHAR(100),
        account_name VARCHAR(255),
        account_number_or_iban VARCHAR(100),
        notes TEXT,
        amount_in_words TEXT,
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;
    await client`
      CREATE TABLE IF NOT EXISTS muthowif_vouchers (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        muthowif_booking_id INTEGER NOT NULL REFERENCES muthowif_bookings(id) ON DELETE CASCADE,
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // Exchange Rates table for BCA SAR→IDR rate history
    await client`
      CREATE TABLE IF NOT EXISTS exchange_rates (
        id SERIAL PRIMARY KEY,
        base_currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        quote_currency VARCHAR(3) NOT NULL DEFAULT 'IDR',
        rate_type VARCHAR(50) NOT NULL DEFAULT 'BANK_NOTES_SELL',
        rate NUMERIC(15, 4) NOT NULL,
        source VARCHAR(50) NOT NULL DEFAULT 'BCA',
        source_url TEXT,
        source_updated_at TIMESTAMP,
        fetched_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // Add exchange rate snapshot columns to invoices (idempotent)
    await client`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'exchange_rate') THEN
          ALTER TABLE invoices ADD COLUMN exchange_rate NUMERIC(15, 4);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'exchange_rate_source') THEN
          ALTER TABLE invoices ADD COLUMN exchange_rate_source VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'exchange_rate_type') THEN
          ALTER TABLE invoices ADD COLUMN exchange_rate_type VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'exchange_rate_source_updated_at') THEN
          ALTER TABLE invoices ADD COLUMN exchange_rate_source_updated_at TIMESTAMP;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'converted_amount_idr') THEN
          ALTER TABLE invoices ADD COLUMN converted_amount_idr NUMERIC(15, 0);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'manual_invoices' AND column_name = 'payment_terms') THEN
          ALTER TABLE manual_invoices ADD COLUMN payment_terms JSONB;
        END IF;
      END $$;
    `;

    // Invoice Terms & Conditions Settings table
    await client`
      CREATE TABLE IF NOT EXISTS invoice_terms_settings (
        id SERIAL PRIMARY KEY,
        type VARCHAR(50) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        title VARCHAR(255) NOT NULL DEFAULT 'Ketentuan Pemesanan',
        check_in_time VARCHAR(20) DEFAULT '16:00',
        check_out_time VARCHAR(20) DEFAULT '12:00',
        terms JSONB NOT NULL,
        notes TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    // Seed default terms settings if table is empty
    const existingTerms = await client`SELECT COUNT(*)::int as count FROM invoice_terms_settings`;
    if ((existingTerms[0]?.count ?? 0) === 0) {
      await client`
        INSERT INTO invoice_terms_settings (type, name, title, check_in_time, check_out_time, terms)
        VALUES 
          (
            'hotel',
            'Invoice Hotel & Booking Umum',
            'Ketentuan Pemesanan',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Pemesanan terkonfirmasi setelah Full Payment.",
              "Pembatalan: Pesanan ini tidak dapat di batalkan dan di refund.",
              "Check-in: {checkInTime} | Check-out: {checkOutTime}.",
              "Perubahan/permintaan khusus tergantung ketersediaan. Harga dapat berubah sebelum pelunasan."
            ])}::jsonb
          ),
          (
            'manual',
            'Invoice Manual',
            'Ketentuan Pemesanan',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Pemesanan terkonfirmasi setelah pembayaran uang muka / termin disetujui sesuai kesepakatan.",
              "Pembatalan & Perubahan: Mengikuti ketentuan dan kebijakan layanan terkait yang telah disepakati.",
              "Pelunasan wajib diselesaikan paling lambat pada tanggal jatuh tempo yang tertera pada invoice."
            ])}::jsonb
          ),
          (
            'transportation',
            'Invoice Transportasi',
            'Syarat & Ketentuan',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Pemesanan transportasi terkonfirmasi setelah pembayaran diterima.",
              "Pembatalan: Mengikuti kebijakan operasional armada.",
              "Perubahan jadwal mohon konfirmasi maksimal 24 jam sebelum penjemputan.",
              "Kapasitas bagasi menyesuaikan jenis kendaraan yang dipesan."
            ])}::jsonb
          ),
          (
            'custom_la',
            'Invoice Land Arrangement (LA)',
            'Ketentuan Pemesanan LA',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Pemesanan Land Arrangement terkonfirmasi setelah deposit / pembayaran disetujui sesuai invoice.",
              "Pembatalan & perubahan jadwal mengikuti regulasi otoritas Saudi serta kebijakan pihak hotel/transportasi.",
              "Pelunasan wajib diselesaikan paling lambat pada tanggal jatuh tempo yang telah disepakati."
            ])}::jsonb
          ),
          (
            'muthowif',
            'Invoice Muthowif',
            'Syarat & Ketentuan Layanan',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Jadwal pendampingan Muthowif terkonfirmasi setelah pembayaran atau uang muka diterima.",
              "Perubahan jadwal mohon dikonfirmasikan paling lambat 24 jam sebelum waktu pelaksanaan kegiatan.",
              "Biaya akomodasi atau transportasi tambahan di luar paket menjadi tanggungan pihak pemesan."
            ])}::jsonb
          ),
          (
            'visa',
            'Invoice Visa Umrah',
            'Ketentuan Visa',
            '16:00',
            '12:00',
            ${JSON.stringify([
              "Pemesanan terkonfirmasi setelah pembayaran sesuai jadwal.",
              "Non-Refundable: Biaya visa/services yang sudah diproses tidak dapat dibatalkan atau dikembalikan.",
              "Estimasi terbit menyesuaikan antrian & kebijakan otoritas; keterlambatan di luar kendali kami.",
              "Pastikan paspor & dokumen sesuai persyaratan; kesalahan data menjadi tanggung jawab pemohon.",
              "Perubahan kebijakan/peraturan dapat terjadi tanpa pemberitahuan sebelumnya."
            ])}::jsonb
          )
        ON CONFLICT (type) DO NOTHING;
      `;
      console.log('[DB Bootstrap] Seeded default invoice terms and conditions settings');
    } else {
      // Ensure visa exists if table was already populated
      await client`
        INSERT INTO invoice_terms_settings (type, name, title, check_in_time, check_out_time, terms)
        VALUES (
          'visa',
          'Invoice Visa Umrah',
          'Ketentuan Visa',
          '16:00',
          '12:00',
          ${JSON.stringify([
            "Pemesanan terkonfirmasi setelah pembayaran sesuai jadwal.",
            "Non-Refundable: Biaya visa/services yang sudah diproses tidak dapat dibatalkan atau dikembalikan.",
            "Estimasi terbit menyesuaikan antrian & kebijakan otoritas; keterlambatan di luar kendali kami.",
            "Pastikan paspor & dokumen sesuai persyaratan; kesalahan data menjadi tanggung jawab pemohon.",
            "Perubahan kebijakan/peraturan dapat terjadi tanpa pemberitahuan sebelumnya."
          ])}::jsonb
        )
        ON CONFLICT (type) DO NOTHING;
      `;
    }

    // 12. notification_logs table & voucher columns
    await client`
      CREATE TABLE IF NOT EXISTS notification_logs (
        id SERIAL PRIMARY KEY,
        booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        type VARCHAR(50) NOT NULL,
        channel VARCHAR(20) NOT NULL,
        recipient VARCHAR(255) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        reference_id VARCHAR(100),
        provider_message_id TEXT,
        error_message TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        sent_at TIMESTAMP,
        failed_at TIMESTAMP,
        metadata JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP;
    `;
    await client`
      ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS sent_by TEXT;
    `;
    await client`
      ALTER TABLE bookings ADD COLUMN IF NOT EXISTS source VARCHAR(255);
    `;

    // Indexes for fast arrival queries & notification lookups
    await client`
      CREATE INDEX IF NOT EXISTS idx_bookings_check_in ON bookings(check_in);
    `;
    await client`
      CREATE INDEX IF NOT EXISTS idx_bookings_booking_status ON bookings(booking_status);
    `;
    await client`
      CREATE INDEX IF NOT EXISTS idx_notification_logs_lookup 
      ON notification_logs(booking_id, type, channel, reference_id);
    `;

    // 13. Paket Tour tables
    await client`
      CREATE TABLE IF NOT EXISTS tour_packages (
        id SERIAL PRIMARY KEY,
        slug VARCHAR(120) NOT NULL UNIQUE,
        title VARCHAR(255) NOT NULL,
        short_description TEXT,
        description TEXT,
        city VARCHAR(50) NOT NULL,
        category VARCHAR(50) NOT NULL DEFAULT 'city_tour',
        duration VARCHAR(100) NOT NULL,
        pickup_area VARCHAR(255),
        cover_image_url TEXT,
        gallery_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
        highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
        itinerary JSONB NOT NULL DEFAULT '[]'::jsonb,
        included JSONB NOT NULL DEFAULT '[]'::jsonb,
        excluded JSONB NOT NULL DEFAULT '[]'::jsonb,
        notes JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_featured BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS tour_package_vehicles (
        id SERIAL PRIMARY KEY,
        tour_package_id INTEGER NOT NULL REFERENCES tour_packages(id) ON DELETE CASCADE,
        vehicle_type VARCHAR(50) NOT NULL,
        vehicle_name VARCHAR(120) NOT NULL,
        min_pax INTEGER NOT NULL DEFAULT 1,
        max_pax INTEGER NOT NULL,
        pricing_mode VARCHAR(20) NOT NULL DEFAULT 'per_vehicle',
        cost_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        selling_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        agent_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS tour_package_addons (
        id SERIAL PRIMARY KEY,
        tour_package_id INTEGER NOT NULL REFERENCES tour_packages(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        description TEXT,
        pricing_mode VARCHAR(20) NOT NULL DEFAULT 'per_group',
        cost_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        selling_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        agent_price NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS tour_bookings (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        booking_type VARCHAR(20) NOT NULL DEFAULT 'package',
        tour_package_id INTEGER REFERENCES tour_packages(id) ON DELETE SET NULL,
        tour_title_snapshot VARCHAR(255) NOT NULL,
        client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        customer_name VARCHAR(255) NOT NULL,
        customer_phone VARCHAR(50),
        customer_email VARCHAR(255),
        user_type VARCHAR(20) NOT NULL DEFAULT 'direct',
        tour_date TIMESTAMP NOT NULL,
        pickup_time VARCHAR(20),
        pickup_location TEXT,
        pax_count INTEGER NOT NULL DEFAULT 1,
        vehicle_option_id INTEGER REFERENCES tour_package_vehicles(id) ON DELETE SET NULL,
        vehicle_name_snapshot VARCHAR(120),
        selected_addons JSONB NOT NULL DEFAULT '[]'::jsonb,
        custom_details JSONB,
        total_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        cost_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        payment_status VARCHAR(30) NOT NULL DEFAULT 'unpaid',
        driver_name VARCHAR(150),
        driver_phone VARCHAR(50),
        vehicle_plate_number VARCHAR(50),
        muthowif_name VARCHAR(150),
        notes TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE INDEX IF NOT EXISTS idx_tour_packages_city_active ON tour_packages(city, is_active);
    `;
    await client`
      CREATE INDEX IF NOT EXISTS idx_tour_bookings_client ON tour_bookings(client_id);
    `;
    await client`
      CREATE INDEX IF NOT EXISTS idx_tour_bookings_status ON tour_bookings(status);
    `;

    // 14. Paket Tour Billing tables (Invoices, Payments, Receipts)
    await client`
      CREATE TABLE IF NOT EXISTS tour_invoices (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        tour_booking_id INTEGER NOT NULL REFERENCES tour_bookings(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL DEFAULT '0',
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        due_date TIMESTAMP NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'draft',
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        notes TEXT,
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS tour_invoice_payments (
        id SERIAL PRIMARY KEY,
        invoice_id INTEGER NOT NULL REFERENCES tour_invoices(id) ON DELETE CASCADE,
        amount NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        method VARCHAR(50) NOT NULL,
        reference_number VARCHAR(100),
        paid_at TIMESTAMP NOT NULL DEFAULT NOW(),
        status VARCHAR(30) NOT NULL DEFAULT 'completed',
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE TABLE IF NOT EXISTS tour_receipts (
        id SERIAL PRIMARY KEY,
        number VARCHAR(50) NOT NULL UNIQUE,
        tour_booking_id INTEGER NOT NULL REFERENCES tour_bookings(id) ON DELETE CASCADE,
        tour_invoice_id INTEGER REFERENCES tour_invoices(id) ON DELETE SET NULL,
        payment_id INTEGER REFERENCES tour_invoice_payments(id) ON DELETE SET NULL,
        total_amount NUMERIC(10, 2) NOT NULL,
        paid_amount NUMERIC(10, 2) NOT NULL,
        balance_due NUMERIC(10, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'SAR',
        issue_date TIMESTAMP NOT NULL DEFAULT NOW(),
        payer_name VARCHAR(255) NOT NULL,
        payer_email VARCHAR(255),
        payer_phone VARCHAR(50),
        payer_address TEXT,
        notes TEXT,
        pdf_url TEXT,
        meta JSONB,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `;

    await client`
      CREATE INDEX IF NOT EXISTS idx_tour_invoices_booking ON tour_invoices(tour_booking_id);
    `;
    await client`
      CREATE INDEX IF NOT EXISTS idx_tour_receipts_booking ON tour_receipts(tour_booking_id);
    `;

    console.log('[DB Bootstrap] Schema check & auto-sync verified successfully');
  } catch (err) {
    console.error('[DB Bootstrap] Warning: Schema auto-sync encountered an issue:', err);
  }
}
