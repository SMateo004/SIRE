-- 0005 · Sin bloqueo duro (ADR-023): nadie escribe app_user.locked_until. user_pin.locked_until sigue (ADR-018).
ALTER TABLE "app_user" DROP COLUMN "locked_until";
