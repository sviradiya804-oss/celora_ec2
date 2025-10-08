const express = require('express');
const router = express.Router();
const Stripe = require('stripe');
const mongoose = require('mongoose');
const Schema = require('../models/schema');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

// Order model
const Order = mongoose.models.orderModel || mongoose.model('orderModel', Schema.order, 'orders');

// Helper: compute amount (in cents) from order document
function computeOrderAmountInCents(order) {
  if (!order) return 0;
  // Prefer order.total if present, otherwise sum product totals
  const total = typeof order.total === 'number' && order.total > 0
    ? order.total
    : (order.products || []).reduce((sum, p) => {
      const price = p.priceAtTime || (p.productDetails && p.productDetails.price) || 0;
      const qty = p.quantity || 1;
      return sum + (price * qty);
    }, 0);
  return Math.round(Number(total) * 100);
}

// Create PaymentIntent and return client_secret
router.post('/create-payment-intent', async (req, res) => {
  try {
    const { orderId, currency = 'usd' } = req.body;
    if (!orderId) return res.status(400).json({ error: 'orderId is required' });

    const order = await Order.findOne({ orderId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const amount = computeOrderAmountInCents(order);
    if (amount <= 0) return res.status(400).json({ error: 'Order amount invalid' });

    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency,
      payment_method_types: ['card'],
      metadata: { orderId }
    });

    res.json({ clientSecret: paymentIntent.client_secret, paymentIntentId: paymentIntent.id });
  } catch (err) {
    console.error('create-payment-intent error', err);
    res.status(500).json({ error: 'Failed to create payment intent' });
  }
});

// Process payment server-side using a PaymentMethod id (recommended) or token
// This endpoint DOES NOT accept raw card numbers. The frontend must send a Stripe payment method id (from Elements) or a token.
router.post('/process-payment', async (req, res) => {
  try {
    const { orderId, paymentMethodId, paymentMethodType = 'card', billingDetails } = req.body;
    if (!orderId) return res.status(400).json({ error: 'orderId is required' });
    if (!paymentMethodId) return res.status(400).json({ error: 'paymentMethodId is required' });

    const order = await Order.findOne({ orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const amount = computeOrderAmountInCents(order);
    if (amount <= 0) return res.status(400).json({ error: 'Order amount invalid' });

    // Create and confirm PaymentIntent server-side using paymentMethodId
    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency: order.currency || 'usd',
      payment_method: paymentMethodId,
      confirm: true,
      off_session: false,
      metadata: { orderId }
    });

    // Handle statuses
    if (paymentIntent.status === 'succeeded') {
      // Update order payment status and details
      order.paymentStatus = 'paid';
      order.paymentDetails = {
        paymentMethod: paymentMethodType,
        amountPaid: amount / 100,
        currency: paymentIntent.currency,
        createdOn: new Date(),
        stripePaymentIntentId: paymentIntent.id
      };
      await order.save();

      // Optionally trigger order fulfillment logic here (webhook will also run)
      return res.json({ success: true, paymentIntentId: paymentIntent.id });
    }

    // If additional action required (3DS), return the client_secret and status for frontend to handle
    if (paymentIntent.status === 'requires_action' || paymentIntent.status === 'requires_payment_method') {
      return res.json({
        success: false,
        requiresAction: true,
        clientSecret: paymentIntent.client_secret,
        status: paymentIntent.status
      });
    }

    // Other statuses
    res.json({ success: false, status: paymentIntent.status, paymentIntent });
  } catch (err) {
    console.error('process-payment error', err);
    // Try to surface Stripe errors
    return res.status(500).json({ error: err.raw?.message || err.message || 'Payment processing failed' });
  }
});

module.exports = router;
