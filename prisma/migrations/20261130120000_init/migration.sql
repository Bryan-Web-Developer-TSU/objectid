-- ObjectID
-- Esquema inicial de producción. Release objetivo: v1.0.0
-- Motor: PostgreSQL 16 o superior (instancia administrada).
-- Este script es la migración base. Los cambios posteriores van en
-- migraciones nuevas, compatibles hacia atrás, para poder revertir la
-- aplicación sin restaurar la base.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE attachment_kind AS ENUM ('receipt', 'manual', 'photo');
CREATE TYPE notification_status AS ENUM ('pending', 'sent', 'failed', 'cancelled');

CREATE TABLE users (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           citext NOT NULL UNIQUE,
    password_hash   text NOT NULL,
    full_name       text NOT NULL,
    phone           text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE password_resets (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash      text NOT NULL,
    expires_at      timestamptz NOT NULL,
    used_at         timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX password_resets_user_idx ON password_resets (user_id);

-- public_code es el ObjectID visible (OID- y 8 caracteres).
-- El UUID interno no se imprime ni se mete en el QR.
CREATE TABLE objects (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    public_code     text NOT NULL UNIQUE,
    qr_revoked_at   timestamptz,
    name            text NOT NULL,
    category        text,
    brand           text,
    model           text,
    serial_number   text,
    purchase_date   date,
    purchase_price  numeric(12, 2),
    currency        char(3) NOT NULL DEFAULT 'MXN',
    notes           text,
    deleted_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT public_code_format CHECK (public_code ~ '^OID-[0-9A-HJKMNP-TV-Z]{8}$'),
    CONSTRAINT purchase_price_nonnegative CHECK (purchase_price IS NULL OR purchase_price >= 0)
);

CREATE INDEX objects_owner_active_idx ON objects (owner_id) WHERE deleted_at IS NULL;
CREATE INDEX objects_name_idx ON objects (owner_id, lower(name));

CREATE TABLE attachments (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    object_id           uuid NOT NULL REFERENCES objects (id) ON DELETE CASCADE,
    kind                attachment_kind NOT NULL,
    storage_key         text NOT NULL UNIQUE,
    original_filename   text NOT NULL,
    mime_type           text NOT NULL,
    size_bytes          bigint NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT attachment_size_positive CHECK (size_bytes > 0),
    CONSTRAINT attachment_size_limit CHECK (
        (kind = 'photo' AND size_bytes <= 8388608)
        OR (kind IN ('receipt', 'manual') AND size_bytes <= 15728640)
    ),
    CONSTRAINT attachment_mime CHECK (
        (kind = 'photo' AND mime_type IN ('image/jpeg', 'image/png', 'image/webp'))
        OR (kind IN ('receipt', 'manual') AND mime_type = 'application/pdf')
    )
);

CREATE INDEX attachments_object_idx ON attachments (object_id, kind);

CREATE TABLE warranties (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    object_id        uuid NOT NULL UNIQUE REFERENCES objects (id) ON DELETE CASCADE,
    provider         text NOT NULL,
    policy_number    text,
    start_date       date NOT NULL,
    end_date         date NOT NULL,
    coverage_notes   text,
    notify_days      integer[] NOT NULL DEFAULT ARRAY[30, 7, 1],
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT warranty_date_order CHECK (end_date >= start_date)
);

CREATE TABLE notification_log (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    warranty_id     uuid NOT NULL REFERENCES warranties (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    days_before     integer NOT NULL,
    scheduled_on    date NOT NULL,
    sent_at         timestamptz,
    status          notification_status NOT NULL DEFAULT 'pending',
    error_message   text,
    CONSTRAINT notification_once UNIQUE (warranty_id, days_before)
);

CREATE INDEX notification_log_pending_idx
    ON notification_log (scheduled_on)
    WHERE status = 'pending';

-- El estado de la garantía no se guarda: se calcula para que no quede
-- desactualizado si el job del día no corre.
CREATE VIEW warranty_status_v AS
SELECT
    w.id AS warranty_id,
    w.object_id,
    w.end_date,
    CASE
        WHEN w.end_date < CURRENT_DATE THEN 'vencida'
        WHEN w.end_date <= CURRENT_DATE + 30 THEN 'por_vencer'
        ELSE 'vigente'
    END AS status
FROM warranties w;

COMMENT ON TABLE users IS 'Cuenta del dueño de los objetos. La contraseña solo se guarda como hash.';
COMMENT ON COLUMN objects.public_code IS 'ObjectID visible. Único. Es el valor que viaja en el QR.';
COMMENT ON COLUMN objects.qr_revoked_at IS 'Si tiene fecha, el escaneo público deja de resolver este objeto.';
COMMENT ON COLUMN objects.deleted_at IS 'Baja lógica. La ficha pública responde como no encontrada.';
COMMENT ON TABLE attachments IS 'Metadatos del archivo. El binario vive en el bucket privado, no en la base.';
COMMENT ON COLUMN notification_log.days_before IS '30, 7 o 1. La llave única evita un segundo correo del mismo aviso.';
