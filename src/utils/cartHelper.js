const mongoose = require('mongoose');
const Schema = require('../models/schema');

// Define models if they don't exist
const Jewelry = mongoose.models.jewelryModel || mongoose.model('jewelryModel', new mongoose.Schema(Schema.jewelry), 'jewelrys');
const Coupon = mongoose.models.couponModel || mongoose.model('couponModel', new mongoose.Schema(Schema.coupon), 'coupons');
const FlatDiscount = mongoose.models.flatDiscountModel || mongoose.model('flatDiscountModel', new mongoose.Schema(Schema.flatdiscount), 'flatdiscounts');

/**
 * Two-rule jewelry pricing engine (single source of truth):
 *   Engagement rings  → pricing.metalPricing[n].finalPrice.{natural|lab}
 *   All other jewelry → addedDiamonds.selectedDiamonds[n].metalPricing[n].priceNatural|priceLab
 */
function getJewelryPrice(product, item) {
    const selectedMetalId = item?.selectedVariant?.selectedOptions?.metaldetail;
    const diamondType = item?.diamondDetails?.diamondType
        || item?.selectedVariant?.selectedOptions?.diamondType
        || 'Natural';
    const isNatural = diamondType.toLowerCase() !== 'lab';
    const priceKey = isNatural ? 'natural' : 'lab';

    const cat = product.category;
    const catValue = (cat && typeof cat === 'object' && cat.value)
        ? cat.value
        : (typeof cat === 'string' ? cat : '');
    const isEngagement = catValue.toLowerCase().includes('engagement');

    if (isEngagement && Array.isArray(product.pricing?.metalPricing) && product.pricing.metalPricing.length > 0) {
        if (selectedMetalId) {
            const entry = product.pricing.metalPricing.find(p => {
                const id = p.metal?.id || p.metal;
                return id && id.toString() === selectedMetalId.toString();
            });
            if (entry?.finalPrice?.[priceKey] > 0) return entry.finalPrice[priceKey];
        }
        // No specific metal selected — return first available entry
        const first = product.pricing.metalPricing[0];
        if (first?.finalPrice?.[priceKey] > 0) return first.finalPrice[priceKey];
    }

    // Non-engagement: addedDiamonds path
    const diamonds = product.addedDiamonds?.selectedDiamonds;
    if (Array.isArray(diamonds) && diamonds.length > 0) {
        const diamond = diamonds[0];
        if (Array.isArray(diamond?.metalPricing) && diamond.metalPricing.length > 0) {
            if (selectedMetalId) {
                const metalEntry = diamond.metalPricing.find(m =>
                    m.metal && m.metal.toString() === selectedMetalId.toString()
                );
                if (metalEntry) {
                    const p = isNatural ? metalEntry.priceNatural : metalEntry.priceLab;
                    if (p > 0) return p;
                }
            }
            const firstMetal = diamond.metalPricing[0];
            const p = isNatural ? firstMetal.priceNatural : firstMetal.priceLab;
            if (p > 0) return p;
        }
    }

    return item?.priceAtTime || product.price || 0;
}

/**
 * Helper function to calculate product price based on selected variations
 */
function calculateProductPrice(product, selectedOptions) {
    let finalPrice = 0;
    if (selectedOptions?.metaldetail) {
        const selectedMetalId = selectedOptions.metaldetail;
        if (product.pricing && Array.isArray(product.pricing.metalPricing)) {
            const pricingEntry = product.pricing.metalPricing.find(p => {
                const metalId = p.metal?.id || p.metal;
                return metalId && metalId.toString() === selectedMetalId.toString();
            });
            if (pricingEntry && pricingEntry.finalPrice) {
                finalPrice = pricingEntry.finalPrice.natural || pricingEntry.finalPrice.lab;
                if (finalPrice && finalPrice > 0) return finalPrice;
            }
        }
    }
    if ((!finalPrice || finalPrice <= 0) && product.price) {
        finalPrice = product.price;
    }
    // Fallback to the full two-rule pricing engine
    if (!finalPrice || finalPrice <= 0) {
        finalPrice = getJewelryPrice(product, { selectedVariant: { selectedOptions } });
    }
    return finalPrice || 0;
}

/**
 * Centrally calculates cart totals, automatic flat discounts, and manual coupons.
 * This is the SINGLE SOURCE OF TRUTH for all pricing in the system.
 */
async function calculateCartSummary(cart) {
    let subtotal = 0;
    let totalItems = 0;
    const appliedDiscounts = [];
    const itemsWithDetails = [];

    // 1. Calculate base subtotal and prepare item details
    for (const item of cart.items) {
        const product = await Jewelry.findById(item.productId);
        if (!product) continue;

        // Use priceAtTime (locked price) or current product price with variants
        let unitPrice = item.priceAtTime;
        if (!unitPrice || unitPrice <= 0) {
            unitPrice = calculateProductPrice(product, item.selectedVariant?.selectedOptions);
        }

        // Total for this item
        const itemSubtotal = unitPrice * item.quantity;
        subtotal += itemSubtotal;
        totalItems += item.quantity;

        itemsWithDetails.push({
            ...item.toObject ? item.toObject() : item,
            product,
            unitPrice,
            itemSubtotal
        });
    }

    // 2. Fetch and apply Automatic Flat Discounts
    const activeFlatDiscounts = await FlatDiscount.find({ status: true });
    let flatDiscountAmount = 0;

    for (const itemData of itemsWithDetails) {
        const product = itemData.product;
        const itemSubtotal = itemData.itemSubtotal;

        let bestDiscountForThisItem = 0;
        let bestFD = null;

        for (const fd of activeFlatDiscounts) {
            // Rule: Check minimum order value against the FULL cart subtotal
            if (subtotal < (fd.minimumOrderValue || 0)) continue;

            let isEligible = false;

            // Eligibility by Product
            if (fd.allowThisDiscount === 'all') {
                isEligible = true;
            } else if (fd.allowThisDiscount === 'selectProducts') {
                if (fd.selectedProductIds?.some(id => id.toString() === product._id.toString())) {
                    isEligible = true;
                }
            }

            // Eligibility by Category
            if (fd.discountCategory) {
                const prodCat = (product.category && typeof product.category === 'object') ? product.category.value : product.category;
                if (prodCat && prodCat.toLowerCase().trim() === fd.discountCategory.toLowerCase().trim()) {
                    // still matching
                } else if (fd.allowThisDiscount === 'selectProducts' && isEligible) {
                    // Allow if product was specifically included
                } else {
                    isEligible = false;
                }
            }

            if (isEligible) {
                // Sensitivity to Natural vs Lab
                const diamondType = product.diamondType || 'Natural';
                const discountValue = (diamondType === 'Lab' || diamondType === 'Both') ? fd.labDiscount : fd.naturalDiscount;

                let currentDiscount = 0;
                if (fd.discountUnit === '%') {
                    currentDiscount = (itemSubtotal * discountValue) / 100;
                } else {
                    currentDiscount = Math.min(discountValue * itemData.quantity, itemSubtotal);
                }

                if (currentDiscount > bestDiscountForThisItem) {
                    bestDiscountForThisItem = currentDiscount;
                    bestFD = { name: fd.discountName, amount: currentDiscount };
                }
            }
        }

        if (bestDiscountForThisItem > 0) {
            flatDiscountAmount += bestDiscountForThisItem;
            appliedDiscounts.push({
                productId: itemData.productId,
                discountName: bestFD.name,
                amount: bestDiscountForThisItem,
                type: 'Automatic'
            });
        }
    }

    // 3. Apply Manual Coupon
    let couponDiscountAmount = 0;
    if (cart.coupon && cart.coupon.code) {
        const coupon = await Coupon.findOne({ couponCode: cart.coupon.code, isActive: true });
        if (coupon) {
            if (coupon.discountType === 'Percentage') {
                couponDiscountAmount = (subtotal * coupon.discountValue) / 100;
            } else if (coupon.discountType === 'Flat') {
                // Flat coupons apply to the remaining balance after automatic discounts
                couponDiscountAmount = Math.min(coupon.discountValue, Math.max(0, subtotal - flatDiscountAmount));
            }
        }
    }

    const total = Math.max(0, subtotal - flatDiscountAmount - couponDiscountAmount);

    return {
        subtotal,
        flatDiscountAmount,
        couponDiscountAmount,
        totalDiscount: flatDiscountAmount + couponDiscountAmount,
        discountAmount: flatDiscountAmount + couponDiscountAmount, // Compatibility
        total,
        itemCount: cart.items.length,
        totalItems,
        hasItems: totalItems > 0,
        appliedDiscounts,
        itemsWithDetails // Useful for checkout processes needing product info
    };
}

module.exports = {
    calculateCartSummary,
    calculateProductPrice,
    getJewelryPrice
};
