// Public contracts of the inventory module (ADR-0008): event types, the permission catalogue and
// the facade interface. Other modules may import only what this file exports, through ../index.ts.
export {
  INVENTORY_PERMISSIONS,
  INVENTORY_SOURCE_EDIT,
  INVENTORY_STOCK_EDIT,
  INVENTORY_STOCK_VIEW,
} from './permissions';
// Consumed by notifications' seller notices (in-app notifications package 4), and by search's
// index of sell units (variants V8).
export { AvailabilityChanged, LowStockReached } from '../domain/events';
export {
  INVENTORY_FACADE,
  MAX_AVAILABILITY_BATCH,
  sellUnitKeyOf,
  type AvailabilityMap,
  type InStockSpansMap,
  type InventoryBatchTooLarge,
  type InventoryFacade,
  type InventoryValidationFailed,
  type SellUnitAvailability,
  type SellUnitKey,
} from './inventory.facade';
export {
  INVENTORY_SELLER_ASSISTANT_FACADE,
  type InventorySellerAssistantFacade,
  type SellerAssistantOfferStock,
  type SellerAssistantStockFailure,
  type SellerAssistantStockLine,
} from './inventory-seller-assistant.facade';
