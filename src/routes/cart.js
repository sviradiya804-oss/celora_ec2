// routes/cart.js
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Schema = require('../models/schema.js');
const Stripe = require("stripe");
const jwt = require('jsonwebtoken');
require("dotenv").config();

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Create schemas and models using your schema definitions
const cartSchema = new mongoose.Schema(Schema.cart);
const orderSchema = new mongoose.Schema(Schema.order);
const couponSchema = new mongoose.Schema(Schema.coupon);
const productSchema = new mongoose.Schema(Schema.product);

// Create models
const Cart = mongoose.models.cartModel || mongoose.model('cartModel', cartSchema, 'carts');
const Order = mongoose.models.orderModel || mongoose.model('orderModel', orderSchema, 'orders');
const Coupon = mongoose.models.couponModel || mongoose.model('couponModel', couponSchema, 'coupons');
const Product = mongoose.models.productModel || mongoose.model('productModel', productSchema, 'products');
const Jewelry = mongoose.models.jewelryModel || mongoose.model('jewelryModel', new mongoose.Schema(Schema.jewelry), 'jewelrys');
// User model - check if it exists or create from User schema file
let User;
try {
  User = mongoose.model('userModel');
} catch (error) {
  // If model doesn't exist, try to import and create it
  try {
    const userSchema = require('../models/User');
    User = mongoose.model('userModel', userSchema, 'users');
  } catch (importError) {
    // If User schema file doesn't exist, create a basic schema
    const basicUserSchema = new mongoose.Schema({
      name: String,
      email: String,
      phone: String,
      _id: mongoose.Schema.Types.ObjectId
    });
    User = mongoose.model('userModel', basicUserSchema, 'users');
  }
}

// Helper function to auto-apply category coupons
async function autoApplyCategoryCoupons(cart, ProductModel) {
  try {
    // Get categories from cart items
    const cartCategories = new Set();
    for (let item of cart.items) {
      const product = await ProductModel.findById(item.productId);
      if (product && product.category) {
        cartCategories.add(product.category);
      }
    }

    if (cartCategories.size === 0) return;

    // Find active category-wide coupons
    const categoryCoupons = await Coupon.find({
      isActive: true,
      categoryWise: true,
      'selectedCategory.categoryName': { $in: Array.from(cartCategories) }
    }).sort({ discountValue: -1 }); // Apply highest discount first

    for (let coupon of categoryCoupons) {
      const isValid = await validateCouponForCart(coupon, cart, ProductModel);
      if (isValid.valid) {
        cart.coupon = {
          code: coupon.couponCode,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          discountAmount: 0, // Will be calculated in checkout
          couponId: coupon._id
        };
        await cart.save(); // Save the cart with the applied coupon
        console.log(`Auto-applied category coupon: ${coupon.couponCode}`);
        break; // Apply only one coupon
      }
    }
  } catch (error) {
    console.error('Error auto-applying category coupons:', error);
  }
}

// Helper function to validate coupon for cart
async function validateCouponForCart(coupon, cart, ProductModel) {
  try {
    // Check if coupon is active
    if (!coupon.isActive) {
      return { valid: false, reason: 'Coupon is not active' };
    }

    // Check expiry date
    if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) {
      return { valid: false, reason: 'Coupon has expired' };
    }

    // Check usage limit
    if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
      return { valid: false, reason: 'Coupon usage limit reached' };
    }

    // For category-wise coupons
    if (coupon.categoryWise && coupon.selectedCategory && coupon.selectedCategory.length > 0) {
      const cartCategories = new Set();
      for (let item of cart.items) {
        const product = await ProductModel.findById(item.productId);
        if (product && product.category) {
          cartCategories.add(product.category);
        }
      }
      
      const couponCategories = coupon.selectedCategory.map(cat => cat.categoryName);
      const hasMatchingCategory = couponCategories.some(cat => cartCategories.has(cat));
      
      if (!hasMatchingCategory) {
        return { valid: false, reason: 'No matching categories in cart' };
      }
    }

    // For product-wise coupons
    if (coupon.productWise && coupon.selectedProducts && coupon.selectedProducts.length > 0) {
      const cartProductIds = cart.items.map(item => item.productId.toString());
      const couponProductIds = coupon.selectedProducts.map(prod => prod.productObjectId.toString());
      
      const hasMatchingProduct = couponProductIds.some(prodId => cartProductIds.includes(prodId));
      
      if (!hasMatchingProduct) {
        return { valid: false, reason: 'No matching products in cart' };
      }
    }

    return { valid: true };
  } catch (error) {
    console.error('Error validating coupon:', error);
    return { valid: false, reason: 'Validation error' };
  }
}

// Helper function to build detailed product description
function buildProductDescription(product, item) {
  let description = [];
  
  if (product.description) {
    description.push(product.description.substring(0, 100));
  }
  
  if (item.selectedVariant && item.selectedVariant !== 'Standard') {
    description.push(`Variant: ${item.selectedVariant}`);
  }
  
  if (product.category) {
    description.push(`Category: ${product.category}`);
  }
  
  if (product.material) {
    description.push(`Material: ${product.material}`);
  }
  
  return description.join(' | ');
}

// Add item to cart
router.post("/add", async (req, res) => {
  try {
    let { sessionId, userId, productId, productType, quantity = 1, selectedOptions, customizations, price, engravingOptions } = req.body;
    console.log("Received productId:", productId);

    if (!productId) {
      return res.status(400).json({ error: "ProductId is required" });
    }

    // Extract userId from req.user if available, otherwise fallback to token
    if (!userId) {
      if (req.user && req.user.userId) {
        userId = req.user.userId;
      } else {
        const authHeader = req.headers.authorization;
        if (!authHeader) {
          return res.status(401).json({ error: "Authorization token is required" });
        }

        const token = authHeader.split(' ')[1]; // Assuming Bearer token format
        try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
          userId = decoded.id;
        } catch (err) {
          return res.status(401).json({ error: "Invalid or expired token" });
        }
      }
    }

    // Remember whether client provided a sessionId
    const clientProvidedSession = !!req.body.sessionId;

    // Generate sessionId if not provided
    if (!sessionId) {
      sessionId = require('uuid').v4();
    }

    // Determine the model to use based on productType
    const ProductModel = Jewelry;
    console.log(({_id: new mongoose.Types.ObjectId(productId)}))
    // Find product using the appropriate model
    const product = await ProductModel.find({_id: new mongoose.Types.ObjectId(productId)});
    console.log("Product result:", product);

    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    // Find an existing active cart. Prefer matching by sessionId when provided by client,
    // but fall back to matching by userId so repeated adds by the same user merge into the
    // same cart even if a sessionId wasn't provided or a new session was generated.
    let cart = null;

    if (clientProvidedSession) {
      // If client supplied a sessionId, try to find by either that session or the userId.
      cart = await Cart.findOne({ isCheckedOut: false, $or: [{ sessionId }, { userId }] });
      // If we found a cart for the user (but with a different sessionId), adopt that cart's sessionId
      if (cart && cart.sessionId && cart.sessionId !== sessionId) {
        sessionId = cart.sessionId;
      }
    } else {
      // No sessionId from client: prefer an existing cart for this user
      cart = await Cart.findOne({ userId, isCheckedOut: false });
      if (cart) {
        // adopt the existing cart's sessionId so future calls include the same session
        sessionId = cart.sessionId;
      }
    }

    if (!cart) {
      cart = new Cart({
        sessionId,
        userId, // Explicitly set userId
        items: [],
        cartId: require('uuid').v1()
      });
    }

    // Check if cart has a pending checkout session
    if (cart.pendingCheckoutSessionId) {
      return res.status(400).json({ 
        error: "Cart is currently in checkout. Please complete or cancel your current checkout before making changes.",
        pendingCheckout: true,
        checkoutSessionId: cart.pendingCheckoutSessionId
      });
    }

    // Check if item already exists in cart - merge duplicate items
    const existingItem = cart.items.find(item => item.productId.toString() === productId);
    
    if (existingItem) {
      // If item already exists, increase quantity instead of adding new item
      existingItem.quantity += quantity;
      if (engravingOptions) {
        existingItem.engravingOptions = engravingOptions; // Update engraving options if provided
      }
      // Update price if provided
      if (price) {
        existingItem.priceAtTime = price;
      }
    } else {
      // Add new item to cart
      cart.items.push({
        productId,
        quantity,
        selectedVariant: { selectedOptions, customizations },
        engravingOptions, // Add engraving options to the new item
        priceAtTime: price || product.price || 0
      });
    }

    cart.updatedOn = new Date();
      await cart.save();
      // Reload cart from DB to ensure latest data
      const freshCart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
      const cartSummary = await calculateCartSummary(freshCart);
      res.json({ 
        success: true,
        message: "Item added to cart", 
        sessionId, // Include sessionId in the response
        totalItems: cartSummary.totalItems, // Total quantity of all items at root level
        cart: {
          ...freshCart.toObject(),
          summary: cartSummary
        }
      });
  } catch (err) {
    console.error("Cart add error:", err);
    if (err.name === 'ValidationError') {
      return res.status(400).json({
        error: 'Validation failed',
        details: err.errors
      });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

// Helper function to calculate cart summary
async function calculateCartSummary(cart) {
  let subtotal = 0;
  let totalItems = 0; // Sum of all quantities
  
  for (const item of cart.items) {
    // First try to use priceAtTime if available
    if (item.priceAtTime) {
      subtotal += item.priceAtTime * item.quantity;
      totalItems += item.quantity;
    } else {
      // Fallback to looking up product
      const product = await Jewelry.findById(item.productId);
      if (product) {
        const itemPrice = product.price;
        subtotal += itemPrice * item.quantity;
        totalItems += item.quantity;
      }
    }
  }
  
  let discountAmount = 0;
  if (cart.coupon && cart.coupon.code) {
    const coupon = await Coupon.findOne({ 
      couponCode: cart.coupon.code, 
      isActive: true 
    });

    if (coupon) {
      if (coupon.discountType === 'Percentage') {
        discountAmount = (subtotal * coupon.discountValue) / 100;
      } else if (coupon.discountType === 'Flat') {
        discountAmount = Math.min(coupon.discountValue, subtotal);
      }
    }
  }

  const total = Math.max(0, subtotal - discountAmount);
  
  return {
    subtotal,
    discountAmount,
    total,
    itemCount: cart.items.length, // Number of unique products
    totalItems, // Total quantity of all items
    hasItems: totalItems > 0
  };
}

// Update quantity
router.put("/update", async (req, res) => {
  try {
    const { sessionId, userId, productId, quantity, engravingOptions } = req.body;

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) return res.status(404).json({ error: "Cart not found" });

    // Check if cart has a pending checkout session
    if (cart.pendingCheckoutSessionId) {
      return res.status(400).json({ 
        error: "Cart is currently in checkout. Please complete or cancel your current checkout before making changes.",
        pendingCheckout: true,
        checkoutSessionId: cart.pendingCheckoutSessionId
      });
    }

    const item = cart.items.find(item => item.productId.toString() === productId);
    if (!item) return res.status(404).json({ error: "Item not found in cart" });

    item.quantity = quantity;
    if (engravingOptions) {
      item.engravingOptions = engravingOptions; // Update engraving options if provided
    }
    await cart.save();

    res.json({ message: "Quantity updated", cart });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Remove item from cart
router.delete("/remove/:productId", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;
    const productId = req.params.productId;

    if (!sessionId || !userId) {
      return res.status(400).json({ error: "SessionId and userId are required" });
    }

    if (!productId) {
      return res.status(400).json({ error: "ProductId is required" });
    }

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    // Find and remove the item
    const itemIndex = cart.items.findIndex(item => item.productId.toString() === productId);
    
    if (itemIndex === -1) {
      return res.status(404).json({ error: "Item not found in cart" });
    }

    // Remove the item
    cart.items.splice(itemIndex, 1);
    cart.updatedOn = new Date();
    await cart.save();

    res.json({ 
      success: true,
      message: "Item removed from cart", 
      cart,
      removedProductId: productId 
    });
  } catch (err) {
    console.error("Remove from cart error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Clear entire cart
router.delete("/clear", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;

    if (!sessionId || !userId) {
      return res.status(400).json({ error: "SessionId and userId are required" });
    }

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    // Clear all items but keep the cart structure
    cart.items = [];
    cart.coupon = undefined; // Also remove any applied coupons
    cart.updatedOn = new Date();
    await cart.save();

    res.json({ 
      success: true,
      message: "Cart cleared successfully", 
      cart 
    });
  } catch (err) {
    console.error("Clear cart error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get cart contents
router.get("/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const { sessionId } = req.query;

    if (!userId) {
      return res.status(400).json({ error: "UserId is required" });
    }

    // Find cart
    const query = { userId, isCheckedOut: false };
    if (sessionId) {
      query.sessionId = sessionId;
    }

    const cart = await Cart.findOne(query).populate({
      path: 'items.productId',
      select: 'title description price images category material weight dimensions'
    });

    if (!cart) {
      return res.json({ 
        success: true,
        totalItems: 0, // No items in empty cart
        cart: {
          items: [],
          coupon: null,
          total: 0
        },
        message: "Cart is empty" 
      });
    }

    // Calculate totals
    let subtotal = 0;
    let totalItems = 0; // Sum of all item quantities
    const validItems = [];

    for (const item of cart.items) {
      if (item.productId) {
        const itemTotal = item.productId.price * item.quantity;
        subtotal += itemTotal;
        totalItems += item.quantity; // Add quantity to total count
        validItems.push({
          ...item.toObject(),
          itemTotal,
          productDetails: {
            title: item.productId.title || item.productId.name,
            name: item.productId.name || item.productId.title,
            description: item.productId.description,
            price: item.productId.price,
            images: item.productId.images,
            category: item.productId.category,
            material: item.productId.material
          },
          priceAtTime: item.productId.price // Store the price at purchase time
        });
      }
    }

    // Calculate discount if coupon applied
    let discountAmount = 0;
    if (cart.coupon && cart.coupon.code) {
      const coupon = await Coupon.findOne({ 
        couponCode: cart.coupon.code, 
        isActive: true 
      });

      if (coupon) {
        if (coupon.discountType === 'Percentage') {
          discountAmount = (subtotal * coupon.discountValue) / 100;
        } else if (coupon.discountType === 'Flat') {
          discountAmount = Math.min(coupon.discountValue, subtotal);
        }
      }
    }

    const total = Math.max(0, subtotal - discountAmount);

    res.json({ 
      success: true,
      totalItems, // Total quantity at root level
      cart: {
        ...cart.toObject(),
        items: validItems,
        summary: {
          subtotal,
          discountAmount,
          total,
          itemCount: validItems.length, // Number of unique products
          totalItems, // Total quantity of all items
          hasItems: totalItems > 0
        }
      }
    });
  } catch (err) {
    console.error("Get cart error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get cart by sessionId (alternative endpoint)
router.get("/session/:sessionId", async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { userId } = req.query;

    if (!sessionId) {
      return res.status(400).json({ error: "SessionId is required" });
    }

    // Find cart
    const query = { sessionId, isCheckedOut: false };
    if (userId) {
      query.userId = userId;
    }

    const cart = await Cart.findOne(query).populate({
      path: 'items.productId',
      select: 'title description price images category material weight dimensions'
    });

    if (!cart) {
      return res.json({ 
        success: true,
        totalItems: 0, // No items in empty cart
        cart: {
          items: [],
          coupon: null,
          total: 0
        },
        message: "Cart is empty" 
      });
    }

    // Calculate cart summary
    const summary = await calculateCartSummary(cart);

    res.json({ 
      success: true,
      totalItems: summary.totalItems, // Total quantity at root level
      cart: {
        ...cart.toObject(),
        summary
      }
    });
  } catch (err) {
    console.error("Get cart by session error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Apply coupon with enhanced logic
router.post("/apply-coupon", async (req, res) => {
  try {
    const { sessionId, userId, code } = req.body;
    
    if (!code) {
      return res.status(400).json({ error: "Coupon code is required" });
    }
    
    // Use your schema for coupon
    const coupon = await Coupon.findOne({ couponCode: code, isActive: true });

    if (!coupon) {
      return res.status(400).json({ error: "Invalid or inactive coupon code" });
    }

    // Check if coupon is within date range
    const now = new Date();
    if (coupon.dateRange && coupon.dateRange.start && coupon.dateRange.end) {
      if (now < coupon.dateRange.start || now > coupon.dateRange.end) {
        return res.status(400).json({ error: "Coupon has expired or is not yet active" });
      }
    }

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    // Check if cart has a pending checkout session
    if (cart.pendingCheckoutSessionId) {
      return res.status(400).json({ 
        error: "Cart is currently in checkout. Please complete or cancel your current checkout before applying coupons.",
        pendingCheckout: true,
        checkoutSessionId: cart.pendingCheckoutSessionId
      });
    }

    // Calculate cart total and determine eligible items
    let cartTotal = 0;
    let eligibleTotal = 0;
    const eligibleItems = [];
    const ineligibleItems = [];

    for (let item of cart.items) {
      const product = await Product.findById(item.productId);
      if (!product) continue;

      const itemTotal = product.price * item.quantity;
      cartTotal += itemTotal;

      let isEligible = false;

      // Check coupon type specificity (category takes priority over product if both are set)
      if (coupon.categoryWise && coupon.selectedCategory && coupon.selectedCategory.length > 0) {
        // Category-specific coupon
        const isEligibleCategory = coupon.selectedCategory.some(cat => 
          cat.categoryName && product.category && 
          product.category.toLowerCase().trim() === cat.categoryName.toLowerCase().trim()
        );
        if (isEligibleCategory) {
          isEligible = true;
        }
      } else if (coupon.productWise && coupon.selectedProducts && coupon.selectedProducts.length > 0) {
        // Product-specific coupon
        const isEligibleProduct = coupon.selectedProducts.some(prod => 
          prod.productObjectId && prod.productObjectId.toString() === product._id.toString()
        );
        if (isEligibleProduct) {
          isEligible = true;
        }
      } else if (!coupon.categoryWise && !coupon.productWise) {
        // General coupon (applies to entire cart)
        isEligible = true;
      }

      if (isEligible) {
        eligibleItems.push({
          ...item,
          product: product,
          itemTotal: itemTotal
        });
        eligibleTotal += itemTotal;
      } else {
        ineligibleItems.push({
          ...item,
          product: product,
          itemTotal: itemTotal
        });
      }
    }

    // Check minimum amount requirement (based on eligible items for specific coupons, or cart total for general)
    const amountToCheck = (coupon.categoryWise || coupon.productWise) ? eligibleTotal : cartTotal;
    if (coupon.minimumAmount && amountToCheck < coupon.minimumAmount) {
      const couponType = coupon.categoryWise ? 'category-specific' : 
                        coupon.productWise ? 'product-specific' : 'general';
      return res.status(400).json({ 
        error: `Minimum order amount of $${coupon.minimumAmount} required for this ${couponType} coupon. Current eligible amount: $${amountToCheck.toFixed(2)}` 
      });
    }

    if (eligibleItems.length === 0) {
      let errorMessage = "This coupon is not applicable to items in your cart";
      if (coupon.categoryWise) {
        const categories = coupon.selectedCategory.map(cat => cat.categoryName).join(', ');
        errorMessage = `This coupon only applies to products in categories: ${categories}`;
      } else if (coupon.productWise) {
        errorMessage = `This coupon only applies to specific selected products`;
      }
      return res.status(400).json({ error: errorMessage });
    }

    // Calculate discount based on eligible items only
    let discountAmount = 0;
    if (coupon.discountType === 'Percentage') {
      discountAmount = (eligibleTotal * coupon.discountValue) / 100;
    } else if (coupon.discountType === 'Flat') {
      discountAmount = Math.min(coupon.discountValue, eligibleTotal); // Don't exceed eligible total
    }

    // Remove any existing coupon (only one coupon allowed)
    cart.coupon = {
      code: coupon.couponCode,
      discount: coupon.discountValue,
      discountType: coupon.discountType,
      discountAmount: discountAmount,
      couponId: coupon._id,
      eligibleTotal: eligibleTotal,
      appliedTo: coupon.categoryWise ? 'category' : 
                 coupon.productWise ? 'product' : 'cart'
    };
    
    cart.updatedOn = new Date();
    await cart.save();

    res.json({ 
      success: true,
      message: "Coupon applied successfully", 
      coupon: {
        code: coupon.couponCode,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        discountAmount: discountAmount
      },
      cartSummary: {
        subtotal: cartTotal,
        discount: discountAmount,
        total: cartTotal - discountAmount
      }
    });
  } catch (err) {
    console.error("Apply coupon error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Auto-apply category coupons
router.post("/auto-apply-coupons", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    // Skip if cart already has a coupon
    if (cart.coupon && cart.coupon.code) {
      return res.json({ 
        message: "Cart already has a coupon applied",
        currentCoupon: cart.coupon 
      });
    }

    // Get all active category-wise coupons
    const categoryCoupons = await Coupon.find({ 
      isActive: true, 
      categoryWise: true,
      $or: [
        { 'dateRange.start': { $exists: false } },
        { 
          'dateRange.start': { $lte: new Date() },
          'dateRange.end': { $gte: new Date() }
        }
      ]
    });

    let bestCoupon = null;
    let maxDiscount = 0;
    let cartTotal = 0;

    // Calculate cart total and find categories
    const cartCategories = new Set();
    for (let item of cart.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        cartTotal += product.price * item.quantity;
        if (product.category) {
          cartCategories.add(product.category.toLowerCase());
        }
      }
    }

    // Find best applicable coupon
    for (let coupon of categoryCoupons) {
      if (coupon.minimumAmount && cartTotal < coupon.minimumAmount) continue;

      const isApplicable = coupon.selectedCategory && coupon.selectedCategory.some(cat =>
        cat.categoryName && cartCategories.has(cat.categoryName.toLowerCase())
      );

      if (isApplicable) {
        let discountAmount = 0;
        if (coupon.discountType === 'Percentage') {
          discountAmount = (cartTotal * coupon.discountValue) / 100;
        } else if (coupon.discountType === 'Flat') {
          discountAmount = coupon.discountValue;
        }

        if (discountAmount > maxDiscount) {
          maxDiscount = discountAmount;
          bestCoupon = coupon;
        }
      }
    }

    if (bestCoupon) {
      cart.coupon = {
        code: bestCoupon.couponCode,
        discount: bestCoupon.discountValue,
        discountType: bestCoupon.discountType,
        discountAmount: maxDiscount,
        couponId: bestCoupon._id,
        autoApplied: true
      };
      cart.updatedOn = new Date();
      await cart.save();

      res.json({
        success: true,
        message: "Best coupon automatically applied",
        coupon: cart.coupon,
        cartSummary: {
          subtotal: cartTotal,
          discount: maxDiscount,
          total: cartTotal - maxDiscount
        }
      });
    } else {
      res.json({
        success: true,
        message: "No applicable coupons found"
      });
    }
  } catch (err) {
    console.error("Auto-apply coupons error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Remove coupon
router.post("/remove-coupon", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;

    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    cart.coupon = undefined;
    cart.updatedOn = new Date();
    await cart.save();

    res.json({ 
      success: true,
      message: "Coupon removed successfully" 
    });
  } catch (err) {
    console.error("Remove coupon error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Update customer information for faster checkout
router.post("/update-customer-info", async (req, res) => {
  try {
    const { 
      userId, 
      phone, 
      billingAddress, 
      shippingAddress, 
      sameAsShipping = false 
    } = req.body;

    if (!userId) {
      return res.status(400).json({ error: "User ID is required" });
    }

    const updateData = {};
    
    if (phone) updateData.phone = phone;
    if (billingAddress) updateData.billingAddress = billingAddress;
    if (shippingAddress) updateData.shippingAddress = shippingAddress;
    
    // If same as shipping is true, copy shipping to billing
    if (sameAsShipping && shippingAddress) {
      updateData.billingAddress = shippingAddress;
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId, 
      updateData, 
      { new: true, runValidators: true }
    ).select('-password -resetPasswordToken');

    if (!updatedUser) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({
      success: true,
      message: "Customer information updated successfully",
      user: updatedUser
    });
  } catch (err) {
    console.error("Update customer info error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get customer information for checkout pre-filling
router.get("/customer-info/:userId", async (req, res) => {
  try {
    const { userId } = req.params;

    const customer = await User.findById(userId)
      .select('-password -resetPasswordToken -resetPasswordExpire');

    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }

    res.json({
      success: true,
      customer: {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        billingAddress: customer.billingAddress,
        shippingAddress: customer.shippingAddress,
        hasStripeCustomer: !!customer.stripeCustomerId
      }
    });
  } catch (err) {
    console.error("Get customer info error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Checkout (creates Stripe session)
router.post("/checkout", async (req, res) => {
  try {
    const { sessionId, userId, shippingDetails } = req.body;

    if (!sessionId || !userId) {
      return res.status(400).json({ error: "SessionId and userId are required" });
    }
    console.log(userId, sessionId);
    
    // Parse shipping details if provided
    let parsedShippingDetails = null;
    if (shippingDetails) {
      parsedShippingDetails = {
        estimatedDeliveryDays: shippingDetails.estimatedDeliveryDays || 5,
        deliveryDateRange: {
          start: shippingDetails.deliveryDateStart ? new Date(shippingDetails.deliveryDateStart) : null,
          end: shippingDetails.deliveryDateEnd ? new Date(shippingDetails.deliveryDateEnd) : null
        },
        shippingMethod: shippingDetails.shippingMethod || 'Standard',
        shippingCost: shippingDetails.shippingCost || 0
      };
      console.log("Parsed shipping details:", parsedShippingDetails);
    }

    // Find cart and populate customer data
    const cart = await Cart.findOne({ 
      sessionId, 
      userId, 
      isCheckedOut: false 
    });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    if (!cart.items || cart.items.length === 0) {
      return res.status(400).json({ error: "Cart is empty" });
    }
    
    // Get user data for pre-filling Stripe checkout
    const customer = await User.findById(userId);
    console.log("Finding customer with userId:", userId);
    console.log("Customer data for checkout:", customer);
    
    // Log initial cart state
    console.log(`\n=== INITIAL CART STATE ===`);
    console.log(`Cart ID: ${cart._id}`);
    console.log(`Items count: ${cart.items.length}`);
    console.log(`Has coupon: ${!!cart.coupon}`);
    if (cart.coupon) {
      console.log(`Coupon details:`, cart.coupon);
    }
    console.log(`=== END INITIAL CART STATE ===\n`);
    
    // Auto-apply category coupons if no coupon is applied
    if (!cart.coupon || !cart.coupon.code) {
      console.log("No coupon applied, checking for auto-apply...");
      await autoApplyCategoryCoupons(cart, Product);
      
      // Re-check cart after auto-apply and reload from DB to get updated coupon
      const updatedCart = await Cart.findById(cart._id);
      if (updatedCart && updatedCart.coupon && updatedCart.coupon.code) {
        cart.coupon = updatedCart.coupon;
        console.log("Auto-applied coupon:", cart.coupon);
      } else {
        console.log("No coupons auto-applied");
      }
    }

    // Validate and update cart items with current prices (including variant pricing)
    const updatedItems = [];
    let subtotalAmount = 0;

    for (let item of cart.items) {
      const product = await Jewelry.findById(item.productId);
      if (!product) {
        return res.status(400).json({ 
          error: `Product not found: ${item.productId}` 
        });
      }
      console.log(item)
      console.log("Processing cart item:", { product}); 
      
      // Calculate price based on selected variant (metal detail) or use existing priceAtTime
      let finalPrice = item.priceAtTime || product.price; // Use priceAtTime first, then base price
      
      // Only recalculate if product price exists and we want to update based on variant
      if (product.price) {
        // Check if metaldetail is selected in the variant
        if (item.selectedVariant && 
            item.selectedVariant.selectedOptions && 
            item.selectedVariant.selectedOptions.metaldetail) {
          
          const selectedMetalId = item.selectedVariant.selectedOptions.metaldetail;
          console.log("Selected metal ID:", selectedMetalId);
          
          // Find the metal in availableMetals to get variant-specific pricing
          if (product.availableMetals && product.availableMetals.length > 0) {
            const selectedMetal = product.availableMetals.find(m => 
              m.metal && m.metal.toString() === selectedMetalId.toString()
            );
            
            if (selectedMetal) {
              console.log("Found selected metal variant:", selectedMetal);
              // If metal variant has custom pricing, use it
              // Otherwise calculate based on metal weight and metal rate
              if (selectedMetal.price) {
                finalPrice = selectedMetal.price;
                console.log("Using variant-specific price:", finalPrice);
              } else if (product.metalWeight && product.metalWeight.weight) {
                // Calculate price based on metal weight * metal rate
                // This would require fetching metal rates from metaldetail collection
                // For now, using base price as fallback
                console.log("Metal weight found, using product price:", product.price);
                finalPrice = product.price;
              }
            }
          }
        }
      } else {
        console.log("Product has no price, using priceAtTime from cart:", finalPrice);
      }
      
      // Validate we have a valid price
      if (!finalPrice || isNaN(finalPrice) || finalPrice <= 0) {
        console.error("No valid price available for product:", product._id);
        return res.status(400).json({ 
          error: `Invalid price for product: ${product.title || product._id}. Please contact support.` 
        });
      }
      
      // Update price to calculated variant price
      item.priceAtTime = finalPrice;
      const itemTotal = finalPrice * item.quantity;
      subtotalAmount += itemTotal;

      // Enhanced product data for Stripe checkout
      let productName = product.title || product.name || "Jewelry Product";
      
      const productDescription = buildProductDescription(product, item);
      console.log("Here is the Product " ,product);
      
      // Get variant-specific images based on selected metal
      const productImages = getProductImages(product, item.selectedVariant);
      
      // Ensure unit_amount is a valid positive integer (in cents)
      const unitAmount = Math.round(Number(finalPrice) * 100);
      
      if (isNaN(unitAmount) || unitAmount <= 0) {
        console.error("Invalid unit amount calculated:", unitAmount, "from price:", finalPrice);
        return res.status(400).json({ 
          error: `Cannot calculate valid price for product: ${productName}` 
        });
      }
      
      // Build engraving metadata string
      let engravingInfo = 'none';
      let engravingText = null;
      let engravingFont = null;
      let engravingPosition = null;
      
      if (item.engravingOptions?.engravingText) {
        engravingText = item.engravingOptions.engravingText;
        engravingFont = item.engravingOptions.font || 'default';
        engravingInfo = `${engravingText} (${engravingFont} font)`;
      } else if (item.selectedVariant?.selectedOptions?.engraving?.text) {
        const eng = item.selectedVariant.selectedOptions.engraving;
        engravingText = eng.text;
        engravingFont = eng.font || 'default';
        engravingPosition = eng.position || 'standard';
        engravingInfo = `${engravingText} (${engravingFont} font, ${engravingPosition} position)`;
      }
      
      // Add main product to Stripe line items
      updatedItems.push({
        price_data: {
          currency: "usd",
          product_data: {
            name: productName,
            description: productDescription,
            images: productImages || [], // Variant-specific product images for Stripe checkout
            metadata: {
              productId: product._id.toString(),
              category: (product.category && product.category.value) ? product.category.value : (typeof product.category === 'string' ? product.category : "Jewelry"),
              variant: typeof item.selectedVariant === 'string' ? item.selectedVariant : JSON.stringify(item.selectedVariant || {}),
              sku: product.sku || product._id.toString(),
              engraving: engravingInfo,
              metalType: item.selectedVariant?.customizations?.metalType || item.customizations?.metalType || 'Not specified',
              ringSize: item.selectedVariant?.selectedOptions?.ringsize || 'Not specified'
            }
          },
          unit_amount: unitAmount, // Already validated positive integer in cents
        },
        quantity: item.quantity,
      });

      // Add engraving as a SEPARATE line item if engraving exists and has a cost
      // Note: Engraving is FREE, so we include it in the product description instead of a separate line item
      // Stripe doesn't allow $0 line items
      if (engravingText) {
        console.log(`Engraving detected: "${engravingText}" - Complimentary (FREE)`);
        // Engraving details are already in product description and metadata
        // No additional cost or line item needed
      }
    }

    let totalAmount = subtotalAmount;
    let discountAmount = 0;
    let coupon = null; // Initialize coupon variable at proper scope

    // Apply coupon discount if exists and valid
    if (cart.coupon && cart.coupon.code) {
      console.log(`\n=== COUPON PROCESSING ===`);
      console.log(`Cart has coupon: ${cart.coupon.code}`);
      
      coupon = await Coupon.findOne({ 
        couponCode: cart.coupon.code, 
        isActive: true 
      });
      
      console.log(`Coupon found in database:`, !!coupon);
      if (coupon) {
        console.log(`Coupon details:`, {
          code: coupon.couponCode,
          type: coupon.discountType,
          value: coupon.discountValue,
          isActive: coupon.isActive
        });
      }

      if (coupon) {
        // Validate coupon is still applicable
        const isValidCoupon = await validateCouponForCart(coupon, cart, Product);
        console.log(`Coupon validation result:`, isValidCoupon);
        
        if (isValidCoupon.valid) {
          console.log(`\n=== CALCULATING DISCOUNT ===`);
          console.log(`Subtotal amount: $${subtotalAmount}`);
          console.log(`Coupon type: ${coupon.discountType}`);
          console.log(`Coupon value: ${coupon.discountValue}`);
          
          if (coupon.discountType === 'Percentage') {
            discountAmount = (subtotalAmount * coupon.discountValue) / 100;
            console.log(`Percentage calculation: ${subtotalAmount} * ${coupon.discountValue}% = $${discountAmount}`);
          } else if (coupon.discountType === 'Flat') {
            discountAmount = Math.min(coupon.discountValue, subtotalAmount);
            console.log(`Flat calculation: min(${coupon.discountValue}, ${subtotalAmount}) = $${discountAmount}`);
          }
          
          totalAmount = subtotalAmount - discountAmount;
          console.log(`Final total: ${subtotalAmount} - ${discountAmount} = $${totalAmount}`);
          console.log(`=== END DISCOUNT CALCULATION ===\n`);

          // Apply discount proportionally to each line item
          if (discountAmount > 0) {
            const discountRatio = discountAmount / subtotalAmount;
            console.log(`\n=== APPLYING DISCOUNT TO LINE ITEMS ===`);
            console.log(`Discount ratio: ${discountRatio.toFixed(4)} (${(discountRatio * 100).toFixed(2)}%)`);
            console.log(`Original line items:`, updatedItems.length);
            
            // Apply proportional discount to products and add discount info
            for (let item of updatedItems) {
              const originalUnitAmount = item.price_data.unit_amount;
              const discountedUnitAmount = Math.round(originalUnitAmount * (1 - discountRatio));
              
              // Ensure the discounted amount is still positive
              if (discountedUnitAmount > 0) {
                item.price_data.unit_amount = discountedUnitAmount;
                
                // Add discount info to product name and description
                const originalPrice = originalUnitAmount / 100;
                const discountedPrice = discountedUnitAmount / 100;
                const savings = originalPrice - discountedPrice;
                
                // Update product name to show discount
                item.price_data.product_data.name = `${item.price_data.product_data.name} (${coupon.couponCode} Applied)`;
                
                // Update description to show savings
                const baseDescription = item.price_data.product_data.description || '';
                item.price_data.product_data.description = `${baseDescription} | 🎉 ${coupon.discountType === 'Percentage' ? 
                  `${coupon.discountValue}% OFF` : 
                  `$${coupon.discountValue} OFF`} | Was: $${originalPrice.toFixed(2)} | You Save: $${savings.toFixed(2)}`;
                
                console.log(`✓ "${item.price_data.product_data.name}": $${originalPrice.toFixed(2)} → $${discountedPrice.toFixed(2)} (saved $${savings.toFixed(2)})`);
              } else {
                console.warn(`⚠️ "${item.price_data.product_data.name}" would be free/negative, setting to $0.01`);
                item.price_data.unit_amount = 1;
              }
            }
            
            console.log(`✓ Updated all products to show coupon: ${coupon.couponCode}`);
            console.log(`=== END LINE ITEM DISCOUNT APPLICATION ===\n`);
          } else {
            console.log(`❌ No discount to apply (discountAmount: ${discountAmount})`);
          }

          console.log(`Applied discount: ${discountAmount} (${coupon.discountType}: ${coupon.discountValue})`);
          console.log(`Subtotal: ${subtotalAmount}, Final total: ${totalAmount}`);

          // Update cart with final discount amount
          cart.coupon.discountAmount = discountAmount;
        } else {
          // Remove invalid coupon
          cart.coupon = undefined;
          console.log("Coupon became invalid, removed from cart");
        }
      } else {
        // Remove non-existent coupon
        cart.coupon = undefined;
        console.log("Coupon not found, removed from cart");
      }
    } else {
      console.log(`\n=== NO COUPON TO PROCESS ===`);
      console.log(`Cart coupon:`, cart.coupon);
      console.log(`Has coupon code:`, !!(cart.coupon && cart.coupon.code));
      console.log(`=== END NO COUPON ===\n`);
    }

    // Prepare customer information for Stripe
    const customerData = {};
    let useStripeCustomer = false;
    
    if (customer) {
      console.log("Customer found:", {
        id: customer._id,
        email: customer.email,
        name: customer.name,
        stripeCustomerId: customer.stripeCustomerId
      });
      
      // Check if customer has existing Stripe customer ID
      if (customer.stripeCustomerId) {
        useStripeCustomer = true;
        console.log("Using existing Stripe customer:", customer.stripeCustomerId);
      } else if (customer.email) {
        console.log("Setting customer email for new Stripe session:", customer.email);
        customerData.customer_email = customer.email;
      }
      
      // Pre-fill billing address if available
      if (customer.billingAddress) {
        customerData.billing_address_collection = 'auto';
      } else {
        customerData.billing_address_collection = 'required';
      }
      
      // Shipping address collection
      customerData.shipping_address_collection = {
        allowed_countries: ['US', 'CA', 'GB', 'AU', 'DE', 'FR', 'IT', 'ES']
      };
      
      // Custom text with customer name
      if (customer.name) {
        customerData.custom_text = {
          submit: {
            message: `Thank you ${customer.name} for choosing Celora Jewelry! Your order will be processed within 1-2 business days.`
          }
        };
      }
      
      // Phone number collection
      customerData.phone_number_collection = {
        enabled: true
      };
    } else {
      console.log("No customer found for userId:", userId);
      // Set defaults for guest checkout
      customerData.billing_address_collection = 'required';
      customerData.shipping_address_collection = {
        allowed_countries: ['US', 'CA', 'GB', 'AU', 'DE', 'FR', 'IT', 'ES']
      };
      customerData.phone_number_collection = {
        enabled: true
      };
    }
    console.log("Customer data for Stripe:", customerData);
    console.log("Use existing Stripe customer:", useStripeCustomer, customer?.stripeCustomerId);
    
    // Create enhanced Stripe checkout session with customer pre-filling
    const sessionConfig = {
      payment_method_types: ["card", "affirm"], // Add Affirm payment option
      line_items: updatedItems,
      mode: "payment",
      success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/payment/cancel?session_id={CHECKOUT_SESSION_ID}`,
      
      // Enable automatic receipt emails from Stripe
      payment_intent_data: {
        receipt_email: customer?.email || null, // Stripe will send automatic receipts
        metadata: {
          orderId: 'pending', // Will be updated when order is created
          customerName: customer?.name || '',
          companyName: 'Celora Jewelry'
        }
      },
      
      // Enhanced metadata
      metadata: {
        cartId: cart._id.toString(),
        userId: userId.toString(),
        sessionId: sessionId,
        originalSubtotal: subtotalAmount.toFixed(2),
        discountAmount: discountAmount.toFixed(2),
        finalTotal: totalAmount.toFixed(2),
        itemCount: cart.items.length.toString(),
        couponCode: cart.coupon?.code || 'none',
        couponType: cart.coupon?.code ? (coupon?.discountType || 'unknown') : 'none',
        couponValue: cart.coupon?.code ? (coupon?.discountValue?.toString() || '0') : '0',
        discountApplied: discountAmount > 0 ? 'yes' : 'no'
      },
      
      // Custom branding message with coupon info
      custom_text: customerData.custom_text || {
        submit: {
          message: discountAmount > 0 ? 
            `🎉 Congratulations! You saved $${discountAmount.toFixed(2)} with coupon ${coupon?.couponCode}! Thank you for choosing Celora Jewelry! Your order will be processed within 1-2 business days.` :
            'Thank you for choosing Celora Jewelry! Your order will be processed within 1-2 business days.'
        }
      },

      // Allow promotion codes in Stripe (optional)
      allow_promotion_codes: false, // We handle coupons in our system
      
      // Automatic tax calculation (if configured in Stripe)
      automatic_tax: {
        enabled: false, // Set to true if you have Stripe Tax configured
      },

      // Customer information pre-filling
      ...customerData
    };

    // If customer has a Stripe customer ID, use it for saved payment methods
    if (useStripeCustomer && customer.stripeCustomerId) {
      try {
        // Verify and update the Stripe customer if needed
        const stripeCustomer = await stripe.customers.retrieve(customer.stripeCustomerId);
        
        // Update Stripe customer email if it's different from our database
        if (stripeCustomer.email !== customer.email && customer.email) {
          await stripe.customers.update(customer.stripeCustomerId, {
            email: customer.email,
            name: customer.name || stripeCustomer.name,
            phone: customer.phone || stripeCustomer.phone
          });
          console.log("Updated Stripe customer email:", customer.email);
        }
        
        sessionConfig.customer = customer.stripeCustomerId;
        sessionConfig.customer_update = {
          address: 'auto',
          name: 'auto'
        };
        
        console.log("Using existing Stripe customer:", customer.stripeCustomerId, "with email:", customer.email);
      } catch (stripeError) {
        console.log("Error updating Stripe customer:", stripeError.message);
        // Fallback: create new customer if existing one is invalid
        if (customer.email) {
          sessionConfig.customer_email = customer.email;
          console.log("Falling back to customer_email due to Stripe customer error:", customer.email);
        }
      }
    } else if (customer && customer.email) {
      // Create or retrieve Stripe customer for future use
      try {
        const stripeCustomer = await stripe.customers.create({
          email: customer.email,
          name: customer.name || '',
          phone: customer.phone || '',
          metadata: {
            userId: userId.toString(),
            source: 'celora_checkout'
          }
        });
        
        // Save Stripe customer ID to user record for future use
        await User.findByIdAndUpdate(userId, { 
          stripeCustomerId: stripeCustomer.id 
        });
        
        sessionConfig.customer = stripeCustomer.id;
        sessionConfig.customer_update = {
          address: 'auto',
          name: 'auto'
        };
        
        // Remove customer_email since we're now using customer ID
        delete sessionConfig.customer_email;
        
        console.log("Created new Stripe customer:", stripeCustomer.id);
      } catch (stripeError) {
        console.log('Error creating Stripe customer:', stripeError.message);
        // Fallback to customer_email if customer creation fails
        if (customer.email) {
          sessionConfig.customer_email = customer.email;
          console.log("Falling back to customer_email:", customer.email);
        }
      }
    } else {
      console.log("No customer data available for Stripe session");
    }

    console.log("Final session config customer info:", {
      hasCustomer: !!sessionConfig.customer,
      hasCustomerEmail: !!sessionConfig.customer_email,
      customer: sessionConfig.customer,
      customer_email: sessionConfig.customer_email,
      customerDataFromDB: {
        email: customer?.email,
        name: customer?.name,
        stripeCustomerId: customer?.stripeCustomerId
      }
    });

    // Debug: Log all line items before creating Stripe session
    console.log("=== STRIPE SESSION DEBUG ===");
    console.log("Total line items:", updatedItems.length);
    console.log("Line items details:", JSON.stringify(updatedItems.map(item => ({
      name: item.price_data.product_data.name,
      unit_amount: item.price_data.unit_amount,
      quantity: item.quantity,
      total_for_item: item.price_data.unit_amount * item.quantity
    })), null, 2));
    
    // Calculate final Stripe total
    const stripeTotalCents = updatedItems.reduce((sum, item) => 
      sum + (item.price_data.unit_amount * item.quantity), 0);
    const stripeTotalDollars = stripeTotalCents / 100;
    
    console.log("Cart totals:", {
      originalSubtotal: subtotalAmount,
      discountAmount,
      expectedTotal: totalAmount,
      stripeCalculatedTotal: stripeTotalDollars,
      hasDiscount: discountAmount > 0,
      couponCode: cart.coupon?.code,
      discountMatches: Math.abs(totalAmount - stripeTotalDollars) < 0.01
    });
    
    // Validate all line items have positive unit_amount
    const invalidItems = updatedItems.filter(item => 
      !item.price_data.unit_amount || 
      item.price_data.unit_amount <= 0 || 
      isNaN(item.price_data.unit_amount)
    );
    
    if (invalidItems.length > 0) {
      console.error("Invalid line items found:", invalidItems);
      return res.status(400).json({
        error: "Invalid pricing data",
        details: "One or more items have invalid prices",
        invalidItems: invalidItems.map(item => ({
          name: item.price_data.product_data.name,
          unit_amount: item.price_data.unit_amount
        }))
      });
    }
    console.log("=== END STRIPE SESSION DEBUG ===");

    const session = await stripe.checkout.sessions.create(sessionConfig);

    // DO NOT mark cart as checked out here - only mark it after successful payment
    // Instead, we'll add a checkout session ID to track the pending checkout
    cart.pendingCheckoutSessionId = session.id;
    cart.updatedOn = new Date();
    await cart.save();

    // Create order record with enhanced data
    const orderProducts = [];
    for (let item of cart.items) {
      const product = await Jewelry.findById(item.productId);
      if (product) {
        // Use the priceAtTime that was calculated with variant pricing
        const itemPrice = item.priceAtTime || product.price;
        
        orderProducts.push({
          productId: item.productId,
          quantity: item.quantity,
          type: product.type || 'Premade', // Use product type, default to Premade
          priceAtTime: itemPrice, // Use variant-aware price
          imageUrl: (product.images && product.images.length > 0) ? product.images[0] : null, // Store first image URL
          productDetails: {
            title: product.title || product.name,
            name: product.name || product.title,
            description: product.description,
            images: product.images || [],
            category: product.category,
            material: product.material,
            price: itemPrice, // Store variant-aware price
            selectedVariant: item.selectedVariant // Store variant info in productDetails
          }
        });
      }
    }

    const order = new Order({
      orderId: require('uuid').v1(),
      customer: userId,
      products: orderProducts,
      total: totalAmount,
      subtotal: subtotalAmount,
      discount: discountAmount,
      coupon: cart.coupon || null,
      shippingDetails: parsedShippingDetails || {
        estimatedDeliveryDays: 5,
        shippingMethod: 'Standard',
        shippingCost: 0
      },
      paymetmethod: 'stripe',
      status: 'Pending',
      stripeSessionId: session.id,
      customerData: {
        email: customer?.email,
        name: customer?.name,
        phone: customer?.phone
      },
      createdBy: userId,
      updatedBy: userId,
      referenceId: require('uuid').v1()
    });

    await order.save();

    res.json({ 
      success: true,
      url: session.url,
      sessionId: session.id,
      orderId: order.orderId,
      orderSummary: {
        subtotal: subtotalAmount,
        discount: discountAmount,
        total: totalAmount,
        itemCount: cart.items.length,
        couponApplied: cart.coupon?.code || null
      }
    });

  } catch (err) {
    console.error("Checkout error:", err);
    res.status(500).json({ 
      error: "Checkout failed",
      details: err.message 
    });
  }
});

/**
 * Helper function to build comprehensive product description for Stripe
 * @param {Object} product - Product object from database
 * @param {Object} cartItem - Cart item with selected options
 * @returns {string} Formatted product description
 */
function buildProductDescription(product, cartItem) {
  let description = product.description || product.shortDescription || '';
  
  // Add product details
  const details = [];
  
  // Metal type from customizations
  if (cartItem.selectedVariant?.customizations?.metalType || cartItem.customizations?.metalType) {
    const metalType = cartItem.selectedVariant?.customizations?.metalType || cartItem.customizations?.metalType;
    details.push(`Metal: ${metalType}`);
  } else if (product.material) {
    details.push(`Material: ${product.material}`);
  }
  
  // Ring size
  if (cartItem.selectedVariant?.selectedOptions?.ringsize) {
    details.push(`Size: ${cartItem.selectedVariant.selectedOptions.ringsize}`);
  }
  
  // Center stone details
  if (cartItem.selectedVariant?.selectedOptions?.centerStone) {
    const stone = cartItem.selectedVariant.selectedOptions.centerStone;
    if (stone.carat) {
      details.push(`Diamond: ${stone.carat} carat${stone.color ? ', ' + stone.color : ''}${stone.clarity ? ', ' + stone.clarity : ''}`);
    }
  }
  
  // Engraving details - prominently show it's FREE
  if (cartItem.engravingOptions?.engravingText) {
    details.push(`✨ FREE Engraving: "${cartItem.engravingOptions.engravingText}"`);
    if (cartItem.engravingOptions.font) {
      details.push(`Font: ${cartItem.engravingOptions.font}`);
    }
    details.push(`🎁 Complimentary Service - No Extra Charge`);
  } else if (cartItem.selectedVariant?.selectedOptions?.engraving?.text) {
    const eng = cartItem.selectedVariant.selectedOptions.engraving;
    details.push(`✨ FREE Engraving: "${eng.text}"`);
    if (eng.font) details.push(`Font: ${eng.font}`);
    if (eng.position) details.push(`Position: ${eng.position}`);
    details.push(`🎁 Complimentary Service - No Extra Charge`);
  }
  
  // Category
  if (product.category) {
    const categoryValue = (product.category.value) ? product.category.value : (typeof product.category === 'string' ? product.category : '');
    if (categoryValue) {
      details.push(`Category: ${categoryValue}`);
    }
  }
  
  // Weight
  if (product.weight) {
    details.push(`Weight: ${product.weight}`);
  }
  
  // Dimensions
  if (product.dimensions) {
    details.push(`Dimensions: ${product.dimensions}`);
  }
  
  // Combine description with details
  if (details.length > 0) {
    description += (description ? ' | ' : '') + details.join(' | ');
  }
  
  // Limit description length for Stripe (max 5000 characters)
  return description.length > 500 ? description.substring(0, 497) + '...' : description;
}

/**
 * Helper function to get product images for Stripe based on selected variant
 * @param {Object} product - Product object from database
 * @param {Object} selectedVariant - Selected variant with metal/color/shape options
 * @returns {Array} Array of image URLs prioritizing variant-specific images
 */
function getProductImages(product, selectedVariant) {
  const images = [];
  
  // PRIORITY 1: Get images based on selected center stone SHAPE
  let selectedShape = null;
  
  // Try to get shape from centerStone selection
  if (selectedVariant?.selectedOptions?.centerStone?.shape || 
      selectedVariant?.selectedOptions?.centerStone?.shapeValue) {
    selectedShape = selectedVariant.selectedOptions.centerStone.shape || 
                   selectedVariant.selectedOptions.centerStone.shapeValue;
  }
  // If no shape in selection, try to get from product's stoneConfiguration
  else if (product.stoneConfiguration?.shapeValue) {
    selectedShape = product.stoneConfiguration.shapeValue;
  }
  // Or try first available shape from product
  else if (product.availableShapes && product.availableShapes.length > 0) {
    const firstShape = product.availableShapes[0];
    selectedShape = firstShape.name || firstShape.shapeCode;
  }
  
  // Normalize shape name to lowercase for matching
  if (selectedShape && typeof selectedShape === 'string') {
    selectedShape = selectedShape.toLowerCase().trim();
    console.log("Looking for images for shape:", selectedShape);
    
    // Check if product has images organized by shape (oval, round, pear, cushion, etc.)
    if (product.images && typeof product.images === 'object' && !Array.isArray(product.images)) {
      // Try exact match first
      if (product.images[selectedShape] && Array.isArray(product.images[selectedShape])) {
        product.images[selectedShape].forEach(img => {
          if (img && typeof img === 'string' && img.startsWith('http')) {
            if (!images.includes(img)) {
              images.push(img);
              console.log("Added shape-specific image:", img);
            }
          }
        });
      }
      
      // If no exact match, try partial match (e.g., "Round Brilliant" matches "round")
      if (images.length === 0) {
        Object.keys(product.images).forEach(shapeKey => {
          if (shapeKey.toLowerCase().includes(selectedShape) || 
              selectedShape.includes(shapeKey.toLowerCase())) {
            if (Array.isArray(product.images[shapeKey])) {
              product.images[shapeKey].forEach(img => {
                if (img && typeof img === 'string' && img.startsWith('http')) {
                  if (!images.includes(img)) {
                    images.push(img);
                    console.log("Added partial shape match image:", img);
                  }
                }
              });
            }
          }
        });
      }
    }
  }
  
  // If still no images and product.images is an object with shape keys, use first available
  if (images.length === 0 && product.images && typeof product.images === 'object' && !Array.isArray(product.images)) {
    const shapeKeys = Object.keys(product.images).filter(key => 
      Array.isArray(product.images[key]) && product.images[key].length > 0
    );
    
    if (shapeKeys.length > 0) {
      const firstShapeKey = shapeKeys[0];
      console.log("Using first available shape images:", firstShapeKey);
      product.images[firstShapeKey].forEach(img => {
        if (img && typeof img === 'string' && img.startsWith('http')) {
          if (!images.includes(img)) {
            images.push(img);
          }
        }
      });
    }
  }
  
  // PRIORITY 2: Get images based on selected metal type
  if (selectedVariant?.selectedOptions?.metaldetail && product.availableMetals) {
    const selectedMetalId = selectedVariant.selectedOptions.metaldetail.toString();
    const selectedMetal = product.availableMetals.find(m => 
      m.metal && m.metal.toString() === selectedMetalId
    );
    
    // If metal has specific images, use them
    if (selectedMetal) {
      if (selectedMetal.image) {
        if (!images.includes(selectedMetal.image)) {
          images.push(selectedMetal.image);
        }
      }
      if (selectedMetal.images && Array.isArray(selectedMetal.images)) {
        selectedMetal.images.forEach(img => {
          if (img && typeof img === 'string' && img.startsWith('http')) {
            if (!images.includes(img)) {
              images.push(img);
            }
          }
        });
      }
    }
  }
  
  // PRIORITY 3: Try to match metal color images from product images array
  if (selectedVariant?.customizations?.metalType && product.images && Array.isArray(product.images)) {
    const metalType = selectedVariant.customizations.metalType.toLowerCase();
    
    // Look for images with metal type in the name/path
    product.images.forEach(img => {
      if (images.length >= 8) return; // Stripe limit
      
      const imgUrl = typeof img === 'string' ? img : img?.url;
      if (imgUrl && imgUrl.toLowerCase().includes(metalType.toLowerCase())) {
        if (!images.includes(imgUrl)) {
          images.push(imgUrl);
        }
      }
    });
  }
  
  // PRIORITY 4: Fallback - Primary image
  if (product.imageUrl && !images.includes(product.imageUrl)) {
    images.push(product.imageUrl);
  }
  
  // PRIORITY 5: Additional images as fallback (if we don't have enough variant-specific images)
  if (images.length < 3 && product.images) {
    // Handle array of images
    if (Array.isArray(product.images)) {
      product.images.forEach(img => {
        if (images.length >= 8) return; // Stripe limit
        
        if (img && typeof img === 'string') {
          if (!images.includes(img) && img.startsWith('http')) {
            images.push(img);
          }
        } else if (img && img.url) {
          if (!images.includes(img.url) && img.url.startsWith('http')) {
            images.push(img.url);
          }
        }
      });
    }
    // Handle object with shape keys - add remaining shapes if needed
    else if (typeof product.images === 'object') {
      Object.keys(product.images).forEach(shapeKey => {
        if (images.length >= 8) return; // Stripe limit
        
        if (Array.isArray(product.images[shapeKey])) {
          product.images[shapeKey].forEach(img => {
            if (images.length >= 8) return;
            if (img && typeof img === 'string' && img.startsWith('http')) {
              if (!images.includes(img)) {
                images.push(img);
              }
            }
          });
        }
      });
    }
  }
  
  // PRIORITY 6: Gallery images (if still need more)
  if (images.length < 3 && product.gallery && Array.isArray(product.gallery)) {
    product.gallery.forEach(img => {
      if (images.length >= 8) return; // Stripe limit
      
      if (img && typeof img === 'string') {
        if (!images.includes(img) && img.startsWith('http')) {
          images.push(img);
        }
      } else if (img && img.url) {
        if (!images.includes(img.url) && img.url.startsWith('http')) {
          images.push(img.url);
        }
      }
    });
  }
  
  // Limit to 8 images (Stripe limit) and return only valid URLs
  return images
    .filter(url => url && (url.startsWith('http') || url.startsWith('https')))
    .slice(0, 8);
}

// Debug endpoint to check cart state
router.get("/debug/cart/:userId/:sessionId", async (req, res) => {
  try {
    const { userId, sessionId } = req.params;
    
    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }
    
    // Get products for the cart items
    const itemsWithProducts = [];
    for (let item of cart.items) {
      const product = await Product.findById(item.productId);
      itemsWithProducts.push({
        cartItem: item,
        product: product ? {
          id: product._id,
          title: product.title,
          price: product.price,
          category: product.category
        } : null
      });
    }
    
    // Check if coupon exists and is valid
    let couponDetails = null;
    if (cart.coupon && cart.coupon.code) {
      const coupon = await Coupon.findOne({ 
        couponCode: cart.coupon.code, 
        isActive: true 
      });
      
      if (coupon) {
        const validation = await validateCouponForCart(coupon, cart, Product);
        couponDetails = {
          found: true,
          coupon: {
            code: coupon.couponCode,
            discountType: coupon.discountType,
            discountValue: coupon.discountValue,
            isActive: coupon.isActive,
            categoryWise: coupon.categoryWise,
            productWise: coupon.productWise
          },
          validation
        };
      } else {
        couponDetails = {
          found: false,
          searchedCode: cart.coupon.code
        };
      }
    }
    
    res.json({
      success: true,
      cart: {
        id: cart._id,
        sessionId: cart.sessionId,
        userId: cart.userId,
        itemCount: cart.items.length,
        isCheckedOut: cart.isCheckedOut,
        coupon: cart.coupon,
        items: itemsWithProducts
      },
      couponDetails
    });
  } catch (err) {
    console.error("Debug cart error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
router.get("/debug/customer/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    
    const customer = await User.findById(userId);
    
    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }
    
    let stripeCustomerData = null;
    if (customer.stripeCustomerId) {
      try {
        stripeCustomerData = await stripe.customers.retrieve(customer.stripeCustomerId);
      } catch (err) {
        stripeCustomerData = { error: err.message };
      }
    }
    
    res.json({
      success: true,
      databaseCustomer: {
        id: customer._id,
        email: customer.email,
        name: customer.name,
        phone: customer.phone,
        stripeCustomerId: customer.stripeCustomerId
      },
      stripeCustomer: stripeCustomerData
    });
  } catch (err) {
    console.error("Debug customer error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Debug endpoint to test discount calculation
router.post("/debug/discount", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;
    
    const cart = await Cart.findOne({ sessionId, userId, isCheckedOut: false });
    if (!cart) {
      return res.status(404).json({ error: "Cart not found" });
    }

    // Calculate totals like in checkout
    let subtotalAmount = 0;
    const itemDetails = [];
    
    for (let item of cart.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        const itemTotal = product.price * item.quantity;
        subtotalAmount += itemTotal;
        itemDetails.push({
          productId: product._id,
          title: product.title,
          price: product.price,
          quantity: item.quantity,
          itemTotal,
          unitAmountCents: Math.round(product.price * 100)
        });
      }
    }

    let discountAmount = 0;
    let discountDetails = null;
    
    if (cart.coupon && cart.coupon.code) {
      const coupon = await Coupon.findOne({ 
        couponCode: cart.coupon.code, 
        isActive: true 
      });

      if (coupon) {
        if (coupon.discountType === 'Percentage') {
          discountAmount = (subtotalAmount * coupon.discountValue) / 100;
        } else if (coupon.discountType === 'Flat') {
          discountAmount = Math.min(coupon.discountValue, subtotalAmount);
        }
        
        discountDetails = {
          couponCode: coupon.couponCode,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          calculatedDiscount: discountAmount
        };
      }
    }

    const totalAmount = subtotalAmount - discountAmount;
    
    // Calculate what would be sent to Stripe
    const discountRatio = discountAmount > 0 ? discountAmount / subtotalAmount : 0;
    const stripeItems = itemDetails.map(item => {
      const originalUnitAmount = item.unitAmountCents;
      const discountedUnitAmount = discountAmount > 0 ? 
        Math.round(originalUnitAmount * (1 - discountRatio)) : originalUnitAmount;
      
      return {
        ...item,
        originalUnitAmount,
        discountedUnitAmount,
        finalItemTotal: (discountedUnitAmount * item.quantity) / 100
      };
    });

    const stripeTotalCents = stripeItems.reduce((sum, item) => 
      sum + (item.discountedUnitAmount * item.quantity), 0);
    
    res.json({
      success: true,
      cartSummary: {
        subtotalAmount,
        discountAmount,
        totalAmount,
        hasDiscount: discountAmount > 0
      },
      discountDetails,
      itemDetails,
      stripeCalculation: {
        discountRatio,
        stripeItems,
        stripeTotalCents,
        stripeTotalDollars: stripeTotalCents / 100,
        calculationMatches: Math.abs(totalAmount - (stripeTotalCents / 100)) < 0.01
      }
    });
  } catch (err) {
    console.error("Debug discount error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Debug endpoint to check product prices
router.get("/debug/products", async (req, res) => {
  try {
    const products = await Product.find().limit(10).select('title price _id');
    
    const productInfo = products.map(product => ({
      id: product._id,
      title: product.title,
      price: product.price,
      priceType: typeof product.price,
      isValid: !isNaN(product.price) && product.price > 0,
      unitAmount: Math.round(Number(product.price || 0) * 100)
    }));
    
    res.json({
      success: true,
      products: productInfo,
      totalProducts: products.length
    });
  } catch (err) {
    console.error("Debug products error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Clear cart API
router.delete("/clear", async (req, res) => {
  try {
    const { sessionId, userId } = req.body;

    if (!sessionId && !userId) {
      return res.status(400).json({
        success: false,
        message: "Session ID or User ID is required"
      });
    }

    // Find and clear the cart
    const query = {};
    if (userId) query.customer = userId;
    if (sessionId) query.sessionId = sessionId;

    const cart = await Cart.findOne(query);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found"
      });
    }

    // Check if cart has a pending checkout session
    if (cart.pendingCheckoutSessionId) {
      return res.status(400).json({ 
        success: false,
        message: "Cart is currently in checkout. Please complete or cancel your current checkout before clearing cart.",
        pendingCheckout: true,
        checkoutSessionId: cart.pendingCheckoutSessionId
      });
    }

    // Clear all items from cart
    cart.items = [];
    cart.subtotal = 0;
    cart.total = 0;
    cart.discount = 0;
    cart.coupon = null;
    cart.updatedAt = new Date();

    await cart.save();

    res.json({
      success: true,
      message: "Cart cleared successfully",
      cart: {
        items: [],
        subtotal: 0,
        total: 0,
        discount: 0,
        itemCount: 0
      }
    });

  } catch (err) {
    console.error("Clear cart error:", err);
    res.status(500).json({
      success: false,
      message: "Failed to clear cart",
      error: err.message
    });
  }
});

// Remove specific product from cart API
router.delete("/remove", async (req, res) => {
  try {
    const { sessionId, userId, productId, selectedVariant } = req.body;

    if (!sessionId && !userId) {
      return res.status(400).json({
        success: false,
        message: "Session ID or User ID is required"
      });
    }

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    // Find the cart
    const query = {};
    if (userId) query.customer = userId;
    if (sessionId) query.sessionId = sessionId;

    const cart = await Cart.findOne(query);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found"
      });
    }

    // Check if cart has a pending checkout session
    if (cart.pendingCheckoutSessionId) {
      return res.status(400).json({ 
        success: false,
        message: "Cart is currently in checkout. Please complete or cancel your current checkout before removing items.",
        pendingCheckout: true,
        checkoutSessionId: cart.pendingCheckoutSessionId
      });
    }

    // Find the item to remove
    const itemIndex = cart.items.findIndex(item => {
      const productMatch = item.productId.toString() === productId;
      const variantMatch = selectedVariant ? item.selectedVariant === selectedVariant : true;
      return productMatch && variantMatch;
    });

    if (itemIndex === -1) {
      return res.status(404).json({
        success: false,
        message: "Product not found in cart"
      });
    }

    // Remove the item
    const removedItem = cart.items[itemIndex];
    cart.items.splice(itemIndex, 1);

    // Recalculate totals
    let newSubtotal = 0;
    for (const item of cart.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        newSubtotal += product.price * item.quantity;
      }
    }

    cart.subtotal = newSubtotal;
    
    // Recalculate discount if coupon is applied
    let newDiscount = 0;
    if (cart.coupon && cart.coupon.code) {
      const coupon = await Coupon.findOne({ 
        couponCode: cart.coupon.code,
        isActive: true,
        'dateRange.start': { $lte: new Date() },
        'dateRange.end': { $gte: new Date() }
      });

      if (coupon) {
        // Recalculate discount based on remaining items
        newDiscount = await calculateCouponDiscount(cart, coupon);
      } else {
        // Remove invalid coupon
        cart.coupon = null;
      }
    }

    cart.discount = newDiscount;
    cart.total = cart.subtotal - cart.discount;
    cart.updatedAt = new Date();

    await cart.save();

    // Populate product details for response
    await cart.populate('items.productId');

    res.json({
      success: true,
      message: "Product removed from cart successfully",
      removedItem: {
        productId: removedItem.productId,
        quantity: removedItem.quantity,
        selectedVariant: removedItem.selectedVariant
      },
      cart: {
        items: cart.items,
        subtotal: cart.subtotal,
        discount: cart.discount,
        total: cart.total,
        itemCount: cart.items.reduce((sum, item) => sum + item.quantity, 0),
        coupon: cart.coupon
      }
    });

  } catch (err) {
    console.error("Remove product error:", err);
    res.status(500).json({
      success: false,
      message: "Failed to remove product from cart",
      error: err.message
    });
  }
});

// Helper function to calculate coupon discount (moved here for reuse)
async function calculateCouponDiscount(cart, coupon) {
  let discount = 0;
  
  if (coupon.categoryWise && coupon.selectedCategory.length > 0) {
    // Category-specific discount
    for (const item of cart.items) {
      const product = await Product.findById(item.productId);
      if (product && coupon.selectedCategory.some(cat => cat.categoryName === product.category)) {
        const itemTotal = product.price * item.quantity;
        if (coupon.discountType === 'Percentage') {
          discount += itemTotal * (coupon.discountValue / 100);
        } else {
          discount += coupon.discountValue;
        }
      }
    }
  } else if (coupon.productWise && coupon.selectedProducts.length > 0) {
    // Product-specific discount
    for (const item of cart.items) {
      const isSelectedProduct = coupon.selectedProducts.some(prod => 
        prod.productObjectId.toString() === item.productId.toString()
      );
      
      if (isSelectedProduct) {
        const product = await Product.findById(item.productId);
        if (product) {
          const itemTotal = product.price * item.quantity;
          if (coupon.discountType === 'Percentage') {
            discount += itemTotal * (coupon.discountValue / 100);
          } else {
            discount += coupon.discountValue;
          }
        }
      }
    }
  } else {
    // General discount on entire cart
    if (coupon.discountType === 'Percentage') {
      discount = cart.subtotal * (coupon.discountValue / 100);
    } else {
      discount = coupon.discountValue;
    }
  }
  
  return Math.min(discount, cart.subtotal); // Don't exceed subtotal
}

// Cancel pending checkout and restore cart availability
router.post("/cancel-pending-checkout", async (req, res) => {
  try {
    const { sessionId, userId, checkoutSessionId } = req.body;

    if (!sessionId && !userId) {
      return res.status(400).json({
        success: false,
        message: "Session ID or User ID is required"
      });
    }

    // Find the cart
    const query = {};
    if (userId) query.customer = userId;
    if (sessionId) query.sessionId = sessionId;

    const cart = await Cart.findOne(query);
    
    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found"
      });
    }

    if (!cart.pendingCheckoutSessionId) {
      return res.status(400).json({
        success: false,
        message: "No pending checkout found for this cart"
      });
    }

    // Optionally verify the checkout session ID matches
    if (checkoutSessionId && cart.pendingCheckoutSessionId !== checkoutSessionId) {
      return res.status(400).json({
        success: false,
        message: "Checkout session ID does not match"
      });
    }

    // Clear the pending checkout session
    cart.pendingCheckoutSessionId = undefined;
    cart.updatedOn = new Date();
    await cart.save();

    res.json({
      success: true,
      message: "Pending checkout cancelled. Cart is now available for modification.",
      cart: {
        items: cart.items,
        subtotal: cart.subtotal,
        discount: cart.discount,
        total: cart.total,
        itemCount: cart.items.reduce((sum, item) => sum + item.quantity, 0),
        coupon: cart.coupon,
        isAvailable: true
      }
    });

  } catch (err) {
    console.error("Cancel pending checkout error:", err);
    res.status(500).json({
      success: false,
      message: "Failed to cancel pending checkout",
      error: err.message
    });
  }
});

module.exports = router;
