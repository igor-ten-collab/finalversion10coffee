-- Сверка без записи. Список для проверки менеджером, без пересчёта истории
-- по текущим ставкам. Лимит баланса и отключение программы в прошлом могли
-- быть законной причиной отсутствия начисления.
BEGIN TRANSACTION READ ONLY;

SELECT enabled, expiry_days, balance_cap, max_redemption_percent
FROM loyalty_settings;

WITH journal AS (
  SELECT order_id, client_id,
         count(*) FILTER (WHERE type = 'accrual') AS accruals,
         coalesce(sum(amount) FILTER (WHERE type = 'accrual' AND status = 'active'), 0) AS earned,
         coalesce(-sum(amount) FILTER (WHERE type = 'reservation' AND status = 'pending'), 0) AS reserved,
         coalesce(-sum(amount) FILTER (WHERE type = 'redemption' AND status = 'active'), 0) AS spent,
         coalesce(sum(amount) FILTER (WHERE type = 'refund'), 0) AS refunded,
         coalesce(-sum(amount) FILTER (WHERE type = 'reversal'), 0) AS reversed
  FROM loyalty_operations
  GROUP BY order_id, client_id
), orders_with_points AS (
  SELECT o.order_id AS number, o.created_at, o.status, o.payment_status,
         to_jsonb(o)->>'coffeesklad_sync_status' AS warehouse_status,
         to_jsonb(o)->>'coffeesklad_order_number' AS warehouse_number,
         nullif(trim(o.payment_external_id), '') IS NOT NULL AS has_payment_id,
         o.status IN ('cancelled', 'returned') OR o.payment_status = 'refunded' AS closed,
         coalesce(o.loyalty_points_redeemed, 0) AS requested,
         o.subtotal - coalesce(o.discount_amount, 0) AS goods,
         coalesce(j.accruals, 0) AS accruals, coalesce(j.earned, 0) AS earned,
         coalesce(j.reserved, 0) AS reserved, coalesce(j.spent, 0) AS spent,
         coalesce(j.refunded, 0) AS refunded, coalesce(j.reversed, 0) AS reversed
  FROM orders o
  LEFT JOIN journal j ON j.order_id = o.id AND j.client_id = o.client_id
  WHERE o.sales_channel = 'retail' AND o.customer_type = 'individual' AND o.client_id IS NOT NULL
)
SELECT number, created_at, status, payment_status, warehouse_status, warehouse_number,
       has_payment_id, requested, reserved, spent, earned, refunded, reversed, issue
FROM orders_with_points
CROSS JOIN LATERAL (VALUES
  ('Доставка без начисления', status = 'delivered' AND payment_status = 'paid' AND goods > 0 AND accruals = 0),
  ('Проверить отгрузку или доставку', payment_status = 'paid' AND NOT closed AND status <> 'delivered' AND accruals = 0),
  ('Проверить выгрузку в КофеСклад', payment_status = 'paid' AND NOT closed AND warehouse_status IN ('error', 'pending')),
  ('Сумма списания не совпала', payment_status = 'paid' AND NOT closed AND requested <> spent),
  ('Незакрытый резерв', reserved > 0 AND (closed OR payment_status IN ('paid', 'cancelled', 'failed'))),
  ('Резерв без ID платежа более суток', reserved > 0 AND payment_status = 'pending' AND NOT has_payment_id AND created_at < now() - interval '1 day'),
  ('Ожидает оплаты более суток', reserved > 0 AND payment_status = 'pending' AND has_payment_id AND created_at < now() - interval '1 day'),
  ('Проверить возврат баллов', closed AND spent <> refunded),
  ('Проверить отмену начисления', closed AND earned > reversed)
) AS checks(issue, needs_review)
WHERE needs_review
ORDER BY created_at DESC, number, issue;

ROLLBACK;
