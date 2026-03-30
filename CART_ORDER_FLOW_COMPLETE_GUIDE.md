# Cart to Order Flow - Complete Admin & Frontend Guide

## 📋 Table of Contents
1. [Cart Structure](#cart-structure)
2. [Adding Items to Cart](#adding-items-to-cart)
3. [Applying Discounts & Coupons](#applying-discounts--coupons)
4. [Cart Summary & Calculations](#cart-summary--calculations)
5. [Checkout Flow](#checkout-flow)
6. [Order Creation](#order-creation)
7. [Admin Operations](#admin-operations)
8. [Cart Behaviors](#cart-behaviors)
9. [API Endpoints](#api-endpoints)

---

## Cart Structure

### Database Model
```javascript
{
  _id: ObjectId,
  cartId: String,           // Unique cart identifier (UUID v4)
  sessionId: String,        // Session identifier for guest users
  userId: ObjectId,         // Reference to User document
  currency: String,         // "usd" or "inr" (default: "usd")
  
  // ITEMS ARRAY
  items: [
    {
      itemId: String,       // Unique item ID (UUID v4)
      productId: ObjectId,  // Reference to Jewelry product
      quantity: Number,     // How many (default: 1)
      priceAtTime: Number,  // Price locked at time of addition
      
      // PRODUCT VARIATIONS
      selectedVariant: {
        selectedOptions: {
          shape: String|ObjectId,       // Diamond shape
          metaldetail: String|ObjectId, // Metal type selected
          ringsize: String,             // Ring size (e.g., "7", "8")
          centerStone: Mixed            // Custom stone specs
        },
        customizations: Mixed           // Extra customizations
      },
      
      // DIAMOND/CUSTOM DETAILS
      diamondDetails: {
        stock_id: String,        // Custom diamond ID
        shape: String,           // Shape name
        carats: Number,          // Carat weight
        carat: Number,           // (alternative field)
        col: String,             // Color grade
        clar: String,            // Clarity grade
        cut: String,
        clarity: String,
        color: String,
        lab: String,             // Lab certification (IGI, GIA, or boolean)
        diamondType: String,     // "Natural", "Lab", etc.
        price: Number,           // Diamond base price
        markup_price: Number     // Customer-facing price
      },
      
      // ENGRAVING
      engravingOptions: {
        engravingText: String,   // Text to engrave
        font: String             // Font style
      },
      
      // PACKAGING
      packaging: ObjectId,       // Packaging product reference
      
      // CREATION
      createdOn: Date,
      updatedOn: Date
    }
  ],
  
  // DISCOUNT/COUPON
  coupon: {
    code: String,            // Coupon code
    discount: Number         // Discount amount
  },
  
  // UTM TRACKING
  utm: {
    source: String,
    medium: String,
    campaign: String,
    term: String,
    content: String
  },
  
  // ANALYTICS
  tracking: {
    ip: String,
    userAgent: String,
    referrer: String
  },
  
  // NOTES
  notes: String,             // Special instructions
  
  // STATUS
  isCheckedOut: Boolean,                    // Marked after successful payment
  pendingCheckoutSessionId: String,         // Stripe session ID if pending
  
  // METADATA
  createdOn: Date,
  updatedOn: Date
}
```

---

## Adding Items to Cart

### Step 1: Frontend sends cart item

```json
{
  "productId": "507f1f77bcf86cd799439011",
  "quantity": 1,
  "selectedVariant": {
    "selectedOptions": {
      "metaldetail": "18K Yellow Gold",
      "ringsize": "7"
    }
  },
  "diamondDetails": {
    "shape": "Round",
    "carats": 1.5,
    "color": "D",
    "clarity": "VS1",
    "lab": false,
    "diamondType": "Natural"
  }
}
```

### Step 2: Backend adds to cart

**Endpoint:** `POST /api/cart/add-item`

```javascript
// CODE FLOW
1. Validate product exists
2. Get product pricing (base price + variant markup + diamond markup)
3. Create cart item object with:
   - itemId: UUID v4
   - productId, quantity, priceAtTime
   - selectedVariant (normalized)
   - diamondDetails (cleaned)
   - engravingOptions (if provided)
   - packaging (if selected)
4. 
5. Push to cart.items array
6. Update timestamps
7. Return updated cart
```

### Step 3: Response

```json
{
  "success": true,
  "cart": {
    "cartId": "abc-123-def-456",
    "currency": "usd",
    "items": [
      {
        "itemId": "item-uuid-1",
        "productDetails": {
          "title": "Brilliance Solitaire Diamond Pendant",
          "price": 6387,
          "images": ["img1.jpg", "img2.jpg"],
          "slug": "brilliance-solitaire-diamond-pendant"
        },
        "quantity": 1,
        "priceAtTime": 6387,
        "itemTotal": 6387
      }
    ],
    "cartSummary": {
      "totalItems": 1,
      "subtotal": 6387,
      "tax": 0,      // Calculated at checkout
      "total": 6387
    }
  }
}
```

---

## Applying Discounts & Coupons

### Coupon Types

#### 1. Flat Discount (Fixed Amount)
```javascript
{
  code: "SAVE100",
  type: "flat",
  discountAmount: 100,
  minCartValue: 500,
  currency: "usd",
  maxUses: 100,
  usedCount: 45,
  isActive: true
}
```

**Calculation:**
```
Subtotal = $1000
Discount = $100 (fixed)
Total = $900
```

#### 2. Percentage Discount
```javascript
{
  code: "SAVE20",
  type: "percentage",
  discountPercentage: 20,    // 20%
  minCartValue: 200,
  currency: "usd"
}
```

**Calculation:**
```
Subtotal = $1000
Discount = $1000 × 20% = $200
Total = $800
```

#### 3. Category-Specific Discount
```javascript
{
  code: "RING15",
  type: "category",
  category: "Rings",
  discountPercentage: 15,
  applicableCategories: ["Rings", "Engagement"]
}
```

**Calculation:**
```
Subtotal {
  Rings: $500 (apply 15% = -$75)
  Earrings: $300 (no discount)
}
Total Discount = $75
Final Total = $725
```

#### 4. CAD Code Targeting
```javascript
{
  code: "DIAMOND10",
  type: "cadcode",
  cadCode: "8401",           // Target specific CAD code
  discountPercentage: 10
}
```

### Applying Coupon to Cart

**Endpoint:** `POST /api/cart/apply-coupon`

```json
{
  "sessionId": "session-123",
  "userId": "user-456",
  "couponCode": "SAVE20"
}
```

**Backend Logic:**
```javascript
1. Find coupon in database
2. Validate:
   - Is coupon active?
   - Is use limit not exceeded?
   - Is it correct currency?
   - Is cart subtotal >= minCartValue?
3. Determine discount type:
   a) FLAT: Deduct fixed amount
   b) PERCENTAGE: Calculate percentage of subtotal
   c) CATEGORY: Filter cart items by category, apply discount to matching items
   d) CADCODE: Filter by product CAD code, apply discount
4. Calculate total discount amount
5. Store in cart.coupon:
   {
     code: "SAVE20",
     discount: 200
   }
6. Update cart
```

**Response:**
```json
{
  "success": true,
  "coupon": {
    "code": "SAVE20",
    "type": "percentage",
    "discount": 200
  },
  "cartSummary": {
    "subtotal": 1000,
    "discount": -200,
    "discountPercentage": 20,
    "total": 800
  }
}
```

### Removing Coupon

**Endpoint:** `POST /api/cart/remove-coupon`

```javascript
// Sets cart.coupon = null
// Recalculates totals without discount

{
  "success": true,
  "cartSummary": {
    "subtotal": 1000,
    "discount": 0,
    "total": 1000
  }
}
```

---

## Cart Summary & Calculations

### Calculation Flow

```
1. GET PRODUCT PRICES
   For each cart.items[i]:
   - Find product in database
   - Get base price
   - Add variant markup (metal, ring size)
   - Add diamond markup (if custom diamond)
   - Apply exchangeRate (if currency = INR)
   - Result: pricePerItem

2. CALCULATE SUBTOTAL
   For each item:
   subtotal += pricePerItem × quantity

3. APPLY COUPON DISCOUNT
   If cart.coupon:
     - Apply discount based on type
     - Result: totalDiscount
   Else:
     - totalDiscount = 0

4. CALCULATE TAX
   tax = (subtotal - totalDiscount) × taxRate
   Note: Tax rate = 18% (GST) in India

5. CALCULATE TOTAL
   total = subtotal - totalDiscount + tax

6. RETURN SUMMARY
```

### API Response

**Endpoint:** `GET /api/cart/view-cart`

```json
{
  "success": true,
  "totalItems": 2,
  "cart": {
    "items": [
      {
        "itemId": "item-1",
        "productDetails": {
          "title": "Diamond Pendant",
          "price": 6387,
          "slug": "diamond-pendant"
        },
        "quantity": 2,
        "priceAtTime": 6387,
        "itemTotal": 12774
      },
      {
        "itemId": "item-2",
        "productDetails": {
          "title": "Diamond Bracelet",
          "price": 1210
        },
        "quantity": 1,
        "priceAtTime": 1210,
        "itemTotal": 1210
      }
    ],
    "coupon": {
      "code": "SAVE20",
      "discount": 2796.8
    },
    "taxBreakdown": {
      "taxRate": 0.18,
      "taxableAmount": 11187.2,
      "taxAmount": 2013.696
    }
  },
  "cartSummary": {
    "totalItems": 2,
    "subtotal": 13984,
    "discount": 2796.8,
    "discountPercentage": 20,
    "tax": 2013.696,
    "total": 13200.896
  }
}
```

---

## Checkout Flow

### Step 1: Initiate Checkout

**Endpoint:** `POST /api/cart/checkout-with-payment`

**Request:**
```json
{
  "sessionId": "session-123",
  "userId": "user-456",
  "cardNumber": "4242424242424242",
  "expiryMonth": "12",
  "expiryYear": "2025",
  "cvv": "123",
  "cardholderName": "John Doe",
  "currency": "usd"
}
```

### Step 2: Validate Cart
```javascript
1. Find cart by sessionId/userId
2. Verify cart is not already checked out
3. Verify cart has items
4. Calculate final summary (subtotal, tax, total)
5. Verify payment amount > 0
```

### Step 3: Create Stripe Charge
```javascript
1. Convert total to cents/paise:
   - USD: total × 100
   - INR: total × 100
2. Create Stripe charge with:
   - amount (in cents/paise)
   - currency (usd/inr)
   - source (token or card)
   - metadata (cart info)
3. Handle payment response:
   - SUCCESS: Continue to Step 4
   - FAILED: Return error, don't create order
```

### Step 4: Create Order

```javascript
FOR EACH ITEM IN CART:
  1. Fetch product from database
  2. Build productDetails object:
     {
       title, name, description,
       images[], imageUrl,
       price, cadCode, slug,
       category, material, metalType,
       diamondDetails,
       packaging, packagingType,
       estimatedDeliveryDays
     }
  3. Create product order entry
  4. Create suborder entry (for independent tracking)

CREATE ORDER DOCUMENT:
{
  orderId: "ORD-{uuid}",
  customer: userId,
  products: [...],            // From cart items
  subOrders: [...],           // One per product
  subtotal: 13984,
  discount: 2796.8,
  total: 13200.896,
  expectedDeliveryDate: Date,
  estimatedDeliveryDays: maxDeliveryDays,
  paymentStatus: "paid",
  paymentDetails: {
    paymentMethod: "card",
    amountPaid: 13200.896,
    currency: "usd",
    stripeChargeId: "ch_1234567890",
    cardChecksum: "4242"
  },
  status: "Confirmed",
  billingAddress: {...},
  shippingAddress: {...},
  createdOn: Date
}

SAVE TO DATABASE
```

### Step 5: Mark Cart as Checked Out
```javascript
cart.isCheckedOut = true
cart.save()
```

### Step 6: Return Response
```json
{
  "success": true,
  "order": {
    "orderId": "ORD-abc-123-def-456",
    "status": "Confirmed",
    "total": 13200.896,
    "currency": "usd",
    "products": [
      {
        "title": "Diamond Pendant",
        "quantity": 2,
        "price": 6387,
        "total": 12774
      }
    ],
    "expectedDelivery": "2026-04-13",
    "estimatedDeliveryDays": 14
  },
  "message": "Order created successfully"
}
```

---

## Order Creation

### Order Structure

```javascript
order: {
  orderId: "ORD-{uuid}",
  referenceId: "{uuid}",
  date: Date,
  customer: ObjectId,          // User reference
  
  // PRODUCTS (from cart)
  products: [
    {
      productId: ObjectId,
      quantity: Number,
      type: "Premade|Custom",
      priceAtTime: Number,
      imageUrl: String,
      productDetails: {
        title, name, description,
        images[], imageUrl,
        price, cadCode, slug,
        category, material, metalType,
        ringSize,
        diamondDetails: {...},
        packaging, packagingType,
        estimatedDeliveryDays,
        selectedVariant
      },
      engravingOptions: {...}
    }
  ],
  
  // SUBORDERS (one per product, independent tracking)
  subOrders: [
    {
      subOrderId: "{uuid}",
      productId: ObjectId,
      quantity: Number,
      type: "Premade|Custom",
      priceAtTime: Number,
      imageUrl: String,
      productDetails: {...},
      status: "Pending",
      progress: {
        confirmed: {...},
        manufacturing: {...},
        qualityAssurance: {...},
        outForDelivery: {...},
        delivered: {...}
      }
    }
  ],
  
  // PRICING
  subtotal: Number,
  discount: Number,
  total: Number,
  
  // DELIVERY
  expectedDeliveryDate: Date,
  estimatedDeliveryDays: Number,
  
  // PAYMENT
  paymentStatus: "paid|pending|failed",
  paymentDetails: {
    paymentMethod: "card|affirm|paypal",
    amountPaid: Number,
    currency: "usd|inr",
    stripeChargeId: String,
    stripeSessionId: String,
    cardChecksum: String
  },
  
  // ADDRESS
  billingAddress: {
    firstName, lastName,
    email, phone,
    address, apartment,
    city, state, zip, country
  },
  shippingAddress: {...},
  
  // STATUS
  status: "Confirmed|Pending|Cancelled",
  
  // META
  createdOn: Date,
  createdBy: ObjectId,
  updatedOn: Date,
  updatedBy: ObjectId
}
```

---

## Admin Operations

### Admin Dashboard Operations

#### 1. View Orders with Filters
```
GET /api/admin/orders
Query Parameters:
  - status: "Confirmed|Pending|Cancelled"
  - paymentStatus: "paid|pending|failed"
  - dateFrom: ISO date
  - dateTo: ISO date
  - currency: "usd|inr"
  - page: 1
  - limit: 20

Response:
  - Total count
  - Filtered orders list
  - Pagination info
```

#### 2. Update Order Status
```
PUT /api/admin/orders/{orderId}/status
Body:
  {
    "newStatus": "Confirmed|Manufacturing|Shipped|Delivered",
    "notes": "Order is being processed"
  }

Updates:
  - order.status
  - order.updatedOn
  - order.updatedBy (admin user ID)
  - Sends notification to customer
```

#### 3. Update SubOrder Status
```
PUT /api/admin/orders/{orderId}/suborder/{subOrderId}
Body:
  {
    "status": "Confirmed|Manufacturing|QA|OutForDelivery|Delivered",
    "progress": {
      "confirmed": {
        "date": Date,
        "approvedBy": adminUserId,
        "images": ["url1", "url2"]
      }
    },
    "tracking": {
      "trackingId": "TRACK-123",
      "trackingLink": "https://..."
    }
  }

Updates:
  - subOrder.status
  - subOrder.progress (nested updates)
  - subOrder.tracking (delivery info)
```

#### 4. Add Invoice/Document
```
PUT /api/admin/orders/{orderId}/documents
Body:
  {
    "invoiceUrl": "https://...",
    "packingSlipUrl": "https://...",
    "shippingLabel": "https://..."
  }
```

#### 5. Update Delivery Date
```
PUT /api/admin/orders/{orderId}/delivery
Body:
  {
    "estimatedDeliveryDays": 21,
    "expectedDeliveryDate": "2026-04-20",
    "reason": "Custom design requires extra time"
  }
```

#### 6. Apply Manual Discount to Existing Order
```
PUT /api/admin/orders/{orderId}/discount
Body:
  {
    "manualDiscountAmount": 500,
    "reason": "Customer service adjustment",
    "adminNotes": "Scratch on setting"
  }

Recalculates:
  - order.total
  - Tax if needed
  - Sends updated invoice to customer
```

#### 7. Refund Order
```
POST /api/admin/orders/{orderId}/refund
Body:
  {
    "refundAmount": 13200.896,
    "reason": "Customer requested refund",
    "refundToSource": true
  }

Process:
  - Refund amount to original payment method (Stripe)
  - Update order.paymentStatus = "refunded"
  - Create refund record
  - Send notification to customer
```

---

## Cart Behaviors

### Behavior 1: Duplicate Item Addition
**Scenario:** User adds same product with same variations twice

```
Before:
items: [
  { itemId: "item-1", productId: "prod-A", quantity: 1 }
]

Action: Add { productId: "prod-A", quantity: 1 }

After:
items: [
  { itemId: "item-1", productId: "prod-A", quantity: 2 }  ← quantity increased
]
OR
items: [
  { itemId: "item-1", productId: "prod-A", quantity: 1 },
  { itemId: "item-2", productId: "prod-A", quantity: 1 }  ← new item (depends on variation)
]
```

**Rule:** If variations are identical, increase quantity. If different variations, add as new item.

### Behavior 2: Coupon Auto-Application
**Scenario:** Coupon should apply to all eligible items automatically

```
Cart Items:
- Product A (Ring, $500) ← matches category
- Product B (Earrings, $300) ← doesn't match category

Coupon: "RING15" (Category: Rings, 15% discount)

Result:
- Discount on A: $500 × 15% = $75
- Discount on B: $0
- Total Discount: $75

Important: Apply to matching items only, not all items
```

### Behavior 3: Price Lock
**Scenario:** Product price changes after user adds to cart

```
Time T1: Product A costs $100
  User adds to cart → priceAtTime: 100

Time T2: Product A price changes to $200
  Cart shows: priceAtTime: 100 (original locked price)
  Frontend displays: $100 (NOT $200)

Result: User charged $100 at checkout, not $200
```

**Rule:** Locked prices are never recalculated.

### Behavior 4: Tax Calculation
**Scenario:** Tax applies only at final checkout, not in cart

```
Cart View:
{
  subtotal: 1000,
  discount: -200,
  tax: 0,              ← Not shown in cart view
  total: 800
}

Checkout View (final):
{
  subtotal: 1000,
  discount: -200,
  taxableAmount: 800,
  tax: 144,            ← 18% GST applied
  total: 944
}
```

**Rule:** Tax is calculated on (subtotal - discount), applied only at checkout.

### Behavior 5: Currency Consistency
**Scenario:** User switches between USD and INR should create new cart

```
Cart 1 (USD):
  currency: "usd"
  items: [Product A - $100]

User switches to INR:
  Create Cart 2:
    currency: "inr"
    items: [Product A - ₹8200]  ← converted with rate 1 USD = 82 INR

Both carts exist independently
```

**Rule:** Don't mix currencies in single cart. Create new cart for currency change.

### Behavior 6: Expired Coupon Handling
**Scenario:** User applies coupon that expires before checkout

```
Check at Checkout:
if (coupon.expiryDate < NOW) {
  Show warning: "This coupon has expired"
  Allow user to:
    a) Remove coupon and proceed
    b) Try different coupon
  Don't apply expired coupon
}
```

**Rule:** Re-validate coupon at checkout, don't assume it's still valid.

### Behavior 7: Out of Stock Handling
**Scenario:** Product becomes out of stock while in cart

```
At Checkout:
if (!product.isInStock) {
  Remove from order
  Notify user: "Product no longer available"
  Show available alternatives
  Recalculate total
}
```

**Rule:** Don't process order with out-of-stock items.

### Behavior 8: Engraving Restrictions
**Scenario:** Some products don't support engraving

```
Product.allowEngraving: false

If user tries to add engraving:
  Return error: "This product doesn't support engraving"
OR
Product.allowEngraving: true
  engravingOptions: {
    engravingText: "Limited to 20 characters",
    font: "Available: Script, Block, Serif"
  }
```

### Behavior 9: Ring Size Requirement
**Scenario:** Rings require ring size, other products don't

```
Product.category: "Rings"
  REQUIRED: selectedVariant.selectedOptions.ringsize
  
  If missing:
    Error: "Please select a ring size"

Product.category: "Earrings"
  Optional: ringsize not needed
  Submit without it
```

---

## API Endpoints

### Cart Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/cart/add-item` | Add product to cart |
| GET | `/api/cart/view-cart` | View cart contents & summary |
| PUT | `/api/cart/update-quantity` | Change item quantity |
| DELETE | `/api/cart/remove-item/{itemId}` | Remove item from cart |
| POST | `/api/cart/apply-coupon` | Apply coupon/discount code |
| POST | `/api/cart/remove-coupon` | Remove applied coupon |
| POST | `/api/cart/checkout-with-payment` | Create order from cart |
| POST | `/api/cart/clear-cart` | Empty cart completely |

### Order Endpoints

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/orders/{orderId}` | Get order details |
| GET | `/api/orders?filter=...` | List user's orders |
| GET | `/api/admin/orders` | Admin: List all orders |
| PUT | `/api/admin/orders/{orderId}/status` | Admin: Update order status |
| PUT | `/api/admin/orders/{orderId}/suborder/{subOrderId}` | Admin: Update suborder |
| PUT | `/api/admin/orders/{orderId}/delivery` | Admin: Update delivery info |
| POST | `/api/admin/orders/{orderId}/refund` | Admin: Process refund |

---

## Key Points Summary

✅ **Cart Structure:** ProductId + Variations + Price Lock + Discount
✅ **Pricing:** Subtotal → Apply Discount → Tax → Final Total
✅ **Discount Types:** Flat, Percentage, Category, CAD Code
✅ **Checkout:** Validate → Process Payment → Create Order → Mark Checked Out
✅ **Orders:** Products + SubOrders + Status Tracking + Payment Proof
✅ **Admin:** View, Update Status, Modify Delivery, Process Refunds
✅ **Behaviors:** Price Lock, Tax Timing, Currency Isolation, Stock Validation

---

## Integration with Frontend

### Required Data from Frontend

**Adding to Cart:**
- productId
- quantity
- selectedVariant (optional)
- diamondDetails (optional)
- engravingOptions (optional)

**Applying Coupon:**
- couponCode
- sessionId/userId

**Checkout:**
- Payment method (Stripe token or card details)
- Billing/Shipping address
- Currency preference

### Data to Display on Frontend

**Cart Page:**
- Item list with images, prices, quantities
- Subtotal and total
- Applied coupon with discount amount
- Estimated delivery date
- Continue Shopping / Checkout buttons

**Order Confirmation:**
- Order ID and date
- Item breakdown with quantities and prices
- Subtotal, discount, tax, total
- Expected delivery date
- Tracking information (when available)

