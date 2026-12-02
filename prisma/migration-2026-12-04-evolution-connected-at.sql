-- Marca quando a conexão Evolution da empresa esteve ativa pela última vez (estado 'open').
-- Serve para o alerta de queda só disparar quando a conexão realmente caiu, e não quando um
-- QR code novo é gerado e ainda não foi escaneado. Idempotente.
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS evolution_connected_at TIMESTAMP NULL;
