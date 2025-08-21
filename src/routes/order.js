const express = require('express');
const router = express.Router();
const mongoose = require("mongoose");
const Schema = require('../models/schema.js');
const generateInvoice = require('../utils/generateInvoice');
const { sendInvoiceEmail } = require('../utils/emailService');
const path = require('path');

// Create models
const Order = mongoose.models.orderModel || mongoose.model('orderModel', Schema.order, 'orders');

// Get user orders
router.get('/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const orders = await Order.find({ customer: userId })
      .populate('products.productId')
      .sort({ createdOn: -1 });
    
    res.json({
      success: true,
      orders
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Get single order
router.get('/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findOne({ orderId })
      .populate('products.productId')
      .populate('customer');
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    res.json({
      success: true,
      order
    });
  } catch (error) {
    console.error('Error fetching order:', error);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

router.post('/complete-order', async (req, res) => {
  try {
    const orderData = req.body;

    const newOrder = new Order({
      ...orderData,
      orderId: require('uuid').v1(),
      referenceId: require('uuid').v1(),
      createdOn: new Date(),
      updatedOn: new Date()
    });
    
    await newOrder.save();

    const invoiceFilename = `invoice-${newOrder._id}.pdf`;
    const invoicePath = path.join(__dirname, '../uploads/invoices', invoiceFilename);

    // Ensure directory exists
    const fs = require('fs');
    const dir = path.dirname(invoicePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    await generateInvoice(newOrder, invoicePath);

    newOrder.invoicePath = `/invoices/${invoiceFilename}`;
    await newOrder.save();

    // Send email with invoice attached
    let emailStatus = null;
    try {
      // Get customer details for email
      const User = mongoose.models.userModel || mongoose.model('userModel', Schema.user, 'users');
      const customer = await User.findById(newOrder.customer);
      
      if (customer && customer.email) {
        emailStatus = await sendInvoiceEmail(
          customer.email,
          customer.name || 'Customer',
          newOrder.orderId,
          invoicePath
        );
        console.log('Invoice email sent successfully');
      } else {
        console.warn('Customer email not found for order:', newOrder.orderId);
      }
    } catch (emailError) {
      console.error('Failed to send invoice email:', emailError);
      emailStatus = { error: emailError.message };
    }

    res.status(200).json({
      success: true,
      message: 'Order completed and invoice generated.',
      order: newOrder,
      invoiceUrl: newOrder.invoicePath,
      emailStatus,
    });

  } catch (error) {
    console.error('Order processing failed:', error);
    res.status(500).json({ 
      success: false,
      message: 'Order processing failed',
      error: error.message 
    });
  }
});

// Test email functionality with sample images
router.post('/test-email-with-images', async (req, res) => {
  try {
    const { 
      email, 
      type = 'manufacturing', 
      imageUrls = [
        'https://picsum.photos/400/300?random=1',
        'https://picsum.photos/400/300?random=2'
      ], // Default sample images
      orderId = 'TEST-ORDER-123',
      customerName = 'Test Customer'
    } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: 'Email is required for testing' });
    }
    
    const emailData = {
      customerName: customerName,
      orderId: orderId,
      orderDate: new Date().toLocaleDateString(),
      trackingId: 'TEST-TRACK-456',
      trackingLink: 'https://tracking.example.com/TEST-TRACK-456'
    };
    
    const { 
      sendOrderConfirmedEmail,
      sendManufacturingEmail,
      sendQualityAssuranceEmail,
      sendOutForDeliveryEmail,
      sendDeliveredEmail,
      sendInvoiceEmail
    } = require('../utils/emailService');
    
    let emailResult;
    switch (type.toLowerCase()) {
      case 'confirmed':
        emailResult = await sendOrderConfirmedEmail(email, emailData, imageUrls);
        break;
      case 'manufacturing':
        emailResult = await sendManufacturingEmail(email, emailData, imageUrls);
        break;
      case 'quality':
        emailResult = await sendQualityAssuranceEmail(email, emailData, imageUrls);
        break;
      case 'delivery':
        emailResult = await sendOutForDeliveryEmail(email, emailData, imageUrls);
        break;
      case 'delivered':
        emailResult = await sendDeliveredEmail(email, emailData);
        break;
      case 'invoice':
        emailResult = await sendInvoiceEmail(email, customerName, orderId, null);
        break;
      default:
        return res.status(400).json({ 
          error: 'Invalid type. Use: confirmed, manufacturing, quality, delivery, delivered, invoice' 
        });
    }
    
    res.json({
      success: true,
      message: `Test ${type} email sent successfully with embedded images`,
      emailResult,
      testData: {
        email,
        type,
        imagesUsed: imageUrls,
        imageCount: imageUrls.length,
        emailData
      }
    });
    
  } catch (error) {
    console.error('Error sending test email with images:', error);
    res.status(500).json({ 
      error: 'Failed to send test email',
      details: error.message 
    });
  }
});
router.post('/test-email', async (req, res) => {
  try {
    const { 
      email, 
      type = 'confirmed', 
      imageUrls = [],
      orderId = 'TEST-ORDER-123',
      customerName = 'Test Customer'
    } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: 'Email is required for testing' });
    }
    
    const emailData = {
      customerName: customerName,
      orderId: orderId,
      orderDate: new Date().toLocaleDateString(),
      trackingId: 'TEST-TRACK-456',
      trackingLink: 'https://tracking.example.com/TEST-TRACK-456',
      date: new Date().toLocaleDateString()
    };
    
    const { 
      sendOrderConfirmedEmail,
      sendManufacturingEmail,
      sendQualityAssuranceEmail,
      sendOutForDeliveryEmail,
      sendDeliveredEmail,
      sendInvoiceEmail
    } = require('../utils/emailService');
    
    let emailResult;
    switch (type.toLowerCase()) {
      case 'confirmed':
        emailResult = await sendOrderConfirmedEmail(email, emailData, imageUrls);
        break;
      case 'manufacturing':
        emailResult = await sendManufacturingEmail(email, emailData, imageUrls);
        break;
      case 'quality':
        emailResult = await sendQualityAssuranceEmail(email, emailData, imageUrls);
        break;
      case 'delivery':
        emailResult = await sendOutForDeliveryEmail(email, emailData, imageUrls);
        break;
      case 'delivered':
        emailResult = await sendDeliveredEmail(email, emailData);
        break;
      case 'invoice':
        // For testing invoice without actual PDF
        emailResult = await sendInvoiceEmail(email, customerName, orderId, null);
        break;
      default:
        return res.status(400).json({ 
          error: 'Invalid type. Use: confirmed, manufacturing, quality, delivery, delivered, invoice' 
        });
    }
    
    res.json({
      success: true,
      message: `Test ${type} email sent successfully`,
      emailResult,
      testData: {
        email,
        type,
        imagesAttached: imageUrls.length,
        emailData
      }
    });
    
  } catch (error) {
    console.error('Error sending test email:', error);
    res.status(500).json({ 
      error: 'Failed to send test email',
      details: error.message 
    });
  }
});

// Update order status with email notification (PUT /api/orders/:orderId/status)
router.put('/:orderId/status', async (req, res) => {
  try {
    const { orderId } = req.params;
    const { 
      newStatus, 
      statusMessage, 
      customerEmail, 
      images = [] 
    } = req.body;
    
    if (!newStatus) {
      return res.status(400).json({ 
        success: false,
        error: 'newStatus is required' 
      });
    }
    
    // Find order
    const order = await Order.findOne({ orderId });
    if (!order) {
      return res.status(404).json({ 
        success: false,
        error: 'Order not found' 
      });
    }
    
    // Update order status
    order.status = newStatus;
    order.updatedOn = new Date();
    await order.save();
    
    // Get customer information
    let customer = null;
    if (customerEmail) {
      // Use provided email
      customer = { email: customerEmail, name: 'Customer' };
    } else {
      // Try to get customer from order
      const User = mongoose.models.userModel || mongoose.model('userModel', Schema.user, 'users');
      customer = await User.findById(order.customer);
    }
    
    if (!customer || !customer.email) {
      return res.status(400).json({ 
        success: false,
        error: 'Customer email not found' 
      });
    }
    
    // Send unified email notification
    const { sendUnifiedOrderEmail } = require('../utils/unifiedEmailService');
    
    const emailData = {
      customerEmail: customer.email,
      customerName: customer.name || 'Customer',
      orderId: order.orderId,
      newStatus: newStatus,
      statusMessage: statusMessage || `Your order status has been updated to ${newStatus}.`,
      total: order.total || 0,
      products: order.products || [],
      images: images,
      showNextSteps: true
    };
    
    const emailResult = await sendUnifiedOrderEmail(emailData);
    
    res.json({
      success: true,
      message: `Order status updated to ${newStatus} and email notification sent`,
      order: {
        orderId: order.orderId,
        status: order.status,
        updatedOn: order.updatedOn
      },
      emailSent: emailResult.success,
      emailResult: emailResult
    });
    
  } catch (error) {
    console.error('Error updating order status:', error);
    res.status(500).json({ 
      success: false,
      error: 'Failed to update order status',
      details: error.message 
    });
  }
});

// Manual email trigger for order status (useful for testing)
router.post('/send-status-email', async (req, res) => {
  try {
    const { orderId, status, imageUrls = [] } = req.body;
    
    if (!orderId || !status) {
      return res.status(400).json({ 
        error: 'orderId and status are required' 
      });
    }
    
    const order = await Order.findOne({ orderId }).populate('customer');
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    // Get customer email
    const User = mongoose.models.userModel || mongoose.model('userModel', Schema.user, 'users');
    const customer = await User.findById(order.customer);
    
    if (!customer || !customer.email) {
      return res.status(400).json({ error: 'Customer email not found' });
    }
    
    const emailData = {
      customerName: customer.name || 'Customer',
      orderId: order.orderId,
      trackingId: order.progress?.outForDelivery?.trackingId || '',
      trackingLink: order.progress?.outForDelivery?.trackingLink || ''
    };
    
    // Import email functions
    const { 
      sendOrderConfirmedEmail,
      sendManufacturingEmail,
      sendQualityAssuranceEmail,
      sendOutForDeliveryEmail,
      sendDeliveredEmail
    } = require('../utils/emailService');
    
    let emailResult;
    switch (status) {
      case 'Confirmed':
        emailResult = await sendOrderConfirmedEmail(customer.email, emailData, imageUrls);
        break;
      case 'Manufacturing':
        emailResult = await sendManufacturingEmail(customer.email, emailData, imageUrls);
        break;
      case 'Quality Assurance':
        emailResult = await sendQualityAssuranceEmail(customer.email, emailData, imageUrls);
        break;
      case 'Out For Delivery':
        emailResult = await sendOutForDeliveryEmail(customer.email, emailData, imageUrls);
        break;
      case 'Delivered':
        emailResult = await sendDeliveredEmail(customer.email, emailData);
        break;
      default:
        return res.status(400).json({ error: 'Invalid status' });
    }
    
    res.json({
      success: true,
      message: `${status} email sent successfully`,
      emailResult,
      imagesAttached: imageUrls.length
    });
    
  } catch (error) {
    console.error('Error sending status email:', error);
    res.status(500).json({ 
      error: 'Failed to send status email',
      details: error.message 
    });
  }
});

module.exports = router;