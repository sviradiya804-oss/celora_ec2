# Dynamic Delivery Days Calculation

## Overview
Delivery times are **automatically calculated** based on product type and whether custom diamonds are selected.

---

## Delivery Time Logic

### **Premade Jewelry** ⏱️ 5 days
- Fixed shipping time
- Product's `estimatedDeliveryDays` field (if set)
- Default: **5 days**

### **Custom Diamond Jewelry** 💎 21 days
- Base shipping: 5 days
- Custom diamond manufacturing: +16 days
- **Total: 21 days**

**Formula:**
```javascript
const hasCustomDiamond = item.diamondDetails && 
                        (item.diamondDetails.stock_id || item.diamondDetails.carats);
const deliveryDays = hasCustomDiamond ? (base + 16) : base;
// base = product.estimatedDeliveryDays || 5
```

---

## Implementation Details

### Files Updated
1. **`src/routes/cart.js`** - Order creation endpoints (4 locations)
2. **`src/routes/checkout-with-payment.js`** - Stripe checkout flow

### Detection Logic
Custom diamond is detected by checking for:
- `diamondDetails.stock_id` — Custom inventory diamond ID
- `diamondDetails.carats` — Custom carat weight

### Calculation Points
| Endpoint | Line | Purpose |
|----------|------|---------|
| POST `/api/cart/checkout` | 1918 | Order creation |
| POST `/api/cart/create-order-with-affirm` | 2303 | Affirm payment |
| POST `/api/cart/create-order-with-affirm` | 2522 | Sub-order creation (affirm) |
| POST `/api/cart/create-order-with-affirm` | 3746 | Sub-order creation (stripe) |
| POST `/api/checkout/create-order` | 157 | Stripe payment checkout |

---

## Database Fields

### Order Schema
```javascript
// Root level
estimatedDeliveryDays: { type: Number }      // Maximum across all items
expectedDeliveryDate: { type: Date }         // Calculated: now + max delivery days

// Product level
products[].productDetails.estimatedDeliveryDays: { type: Number }

// Sub-order level
subOrders[].productDetails.estimatedDeliveryDays: { type: Number }
```

### Cart Schema
```javascript
// Item level
items[].diamondDetails: {
  stock_id: { type: String },      // Custom diamond ID (triggers +16 days)
  carats: { type: Number },        // Custom diamond weight (triggers +16 days)
  // ... other diamond fields
}
```

---

## Examples

### Example 1: Premade Ring (No Custom Diamond)
```json
{
  "selectedVariant": {
    "metaldetail": "68afea760686a0c9081db6ad",
    "ringsize": "7"
  },
  "diamondDetails": null  // OR empty object
}
```
→ **Delivery: 5 days** ✓

### Example 2: Ring with Custom Diamond
```json
{
  "selectedVariant": {
    "metaldetail": "68afea760686a0c9081db6ad",
    "ringsize": "7"
  },
  "diamondDetails": {
    "stock_id": "D3EE0CF70",        // ← Triggers +16 days
    "shape": "OVAL",
    "carats": 0.58,                 // ← Could also trigger +16 days
    "col": "D",
    "clar": "VVS2",
    "lab": "IGI",
    "diamondType": "Natural"
  }
}
```
→ **Delivery: 5 + 16 = 21 days** ✓

### Example 3: Multiple Items
```json
{
  "items": [
    { "diamondDetails": null, "estimatedDeliveryDays": 5 },      // Premade
    { "diamondDetails": { "stock_id": "D123" }, ... },           // Custom (21)
    { "diamondDetails": null, "estimatedDeliveryDays": 7 }       // Special (7)
  ]
}
```
→ **Max Delivery: 21 days** (second item with custom diamond)

---

## Order Response Example
```json
{
  "orderId": "5486b0e0-2c38-11f1-8c28-e17269d1c7e2",
  "estimatedDeliveryDays": 21,
  "expectedDeliveryDate": "2026-04-20T18:29:59.000Z",
  "products": [
    {
      "productDetails": {
        "title": "Diamond Pendant",
        "estimatedDeliveryDays": 21,
        "diamondDetails": {
          "stock_id": "D3EE0CF70",  // ← Custom diamond detected
          "carats": 0.58
        }
      }
    }
  ]
}
```

---

## Testing

### Run Custom Diamond Flow Test
```bash
node test-custom-diamond-flow.js
```

**Expected Output:**
```
✓ Estimated Delivery: 21 days
✓ Longer delivery time set (21 days)
```

### Verify in Database
```javascript
// Should have estimatedDeliveryDays = 21
db.orders.findOne({ "products.diamondDetails.stock_id": "D3EE0CF70" })
```

---

## Notes

- ✅ **Automatic**: No manual configuration needed
- ✅ **Fallback Safe**: Defaults to product's `estimatedDeliveryDays` or 5 days
- ✅ **Multi-item Aware**: Uses maximum delivery days across all cart items
- ✅ **Consistent**: Same logic across all checkout flows (Stripe, Affirm, Standard)
- ⚠️ **Assumption**: All custom diamonds require exactly 16 extra manufacturing days

---

## Future Enhancements

1. **Configurable Manufacturing Time**
   - Make the +16 days configurable via admin
   - Different times for different diamond types

2. **Metal Processing Time**
   - Add extra days for special metal types (Platinum, etc.)

3. **Engraving Addition**
   - Add days if `engravingDetails.hasEngraving === true`

4. **Seasonal Adjustments**
   - Increase delivery days during peak seasons
   - Holiday schedules

5. **Stock-Based Calculation**
   - If diamond in stock: 5 days
   - If diamond not in stock: 21+ days
