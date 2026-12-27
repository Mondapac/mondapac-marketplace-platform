SET lock_timeout = '5s';

-- In a migration of its own, after the columns: a scan under SHARE UPDATE EXCLUSIVE, so writes go on.
ALTER TABLE "reporting"."seller_orders" VALIDATE CONSTRAINT "seller_orders_own_tax_check";
ALTER TABLE "reporting"."seller_orders" VALIDATE CONSTRAINT "seller_orders_platform_status_check";
ALTER TABLE "reporting"."courier_invoices" VALIDATE CONSTRAINT "courier_invoices_billed_check";
