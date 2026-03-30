# Dynamic Delivery Days Calculation

## Overview
Delivery times are **100% database-driven**. No hardcoded values - everything comes from the database.

---

## Simple Logic

```javascript
// That's it! Fully dynamic from database
const deliveryDays = product.estimatedDeliveryDays || 5;  // Default: 5 if not set
```

---

## How It Works

### Source of Truth: Product Database
Each product in the database has an optional `estimatedDeliveryDays` field:

```json
{
  "_id": "69636b207df16fa9202874d7",
  "title": "Diamond Pendant",
  "estimatedDeliveryDays": 21   // ← Whatever is in DB, we use it
}
```

### Order Creation Flow
1. **Get cart items** → products selected by customer
2. **Find each product in DB** → fetch its `estimatedDeliveryDays`
3. **Use that value** → no additions, no calculations
4. **Find maximum** → if multiple items, use the longest delivery time
5. **Calculate delivery date** → today + max estimated days

---

## Examples

### Premade Ring (from database)
```json
{
  "title": "Classic Gold Ring",
  "estimatedDeliveryDays": 5    // In database
}
```
→ **Order delivery: 5 days** ✓

### Custom Diamond Ring (from database)  
```json
{
  "title": "Custom Diamond Ring",
  "estimatedDeliveryDays": 21   // In database
}
```
→ **Order delivery: 21 days** ✓

### Special Platinum Ring (from database)
```json
{
  "title": "Platinum Special",
  "estimatedDeliveryDays": 30   // In database
}
```
→ **Order delivery: 30 days** ✓

### Default (not set in database)
```json
{
  "title": "Any Product",
  // estimatedDeliveryDays not set
}
```
→ **Order delivery: 5 days** (default) ✓

---

## Multi-Item Orders

If customer orders multiple items with different delivery times:

```javascript
items: [
  { product: "Ring", estimatedDeliveryDays: 5 },
  { product: "Custom Diamond", estimatedDeliveryDays: 21 },
  { product: "Pendant", estimatedDeliveryDays: 7 }
]
```

→ **Order delivery: 21 days** (maximum of all items)

Why? Customer gets all items at once, so order ships when the slowest item is ready.

---

## Order Response

```json
{
  "orderId": "abc-123",
  "estimatedDeliveryDays": 21,
  "expectedDeliveryDate": "2026-04-20T18:29:59Z",
  "products": [
    {
      "title": "Diamond Pendant",
      "productDetails": {
        "estimatedDeliveryDays": 21  // From product DB entry
      }
    }
  ]
}
```

---

## Implementation Files

| File | Location | Purpose |
|------|----------|---------|
| `src/routes/cart.js` | Line 1918 | Order creation: read from product DB |
| `src/routes/cart.js` | Line 2303 | Affirm checkout: read from product DB |
| `src/routes/cart.js` | Line 2522 | Affirm sub-orders: read from product DB |
| `src/routes/cart.js` | Line 3746 | Stripe sub-orders: read from product DB |
| `src/routes/checkout-with-payment.js` | Line 157 | Stripe payment: read from product DB |

All use the same logic:
```javascript
const productDeliveryDays = product.estimatedDeliveryDays || 5;
```

---

## Setting Up Products

To set custom delivery days for your products:

### Via MongoDB Shell
```javascript
db.jewelrys.updateOne(
  { _id: ObjectId("product-id") },
  { $set: { estimatedDeliveryDays: 21 } }
)
```

### Via API (create a product admin endpoint)
```javascript
{
  "title": "Custom Diamond Ring",
  "estimatedDeliveryDays": 21,  // ← Add this field
  "price": 5000,
  // ... other fields
}
```

### Diamond Products Example
- **Premade diamonds**: `estimatedDeliveryDays: 5`
- **Custom diamonds**: `estimatedDeliveryDays: 21`
- **Special orders**: `estimatedDeliveryDays: 30+`

---

## Testing

### Check Current Values
```bash
db.jewelrys.find({ estimatedDeliveryDays: { $exists: true } }).pretty()
```

### Run Test
```bash
node test-custom-diamond-flow.js
```

Output shows actual `estimatedDeliveryDays` from database.

---

## Benefits

✅ **No hardcoding** - All values in database  
✅ **Flexible** - Change delivery times without code changes  
✅ **Product-specific** - Different products, different delivery times  
✅ **Admin control** - Manage from database/admin panel  
✅ **Future-proof** - Easy to add seasonal adjustments, promotional changes, etc.

---

## Future Enhancements

1. **Admin Panel** - UI to set `estimatedDeliveryDays` per product
2. **Seasonal Updates** - Modify delivery days for peak seasons
3. **Promotional Events** - Faster shipping for limited time
4. **Product Categories** - Different delivery times by category
5. **Stock-based** - Faster if in stock, slower if made-to-order

