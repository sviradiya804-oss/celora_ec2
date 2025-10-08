// Test script for checkout with card payment
const axios = require('axios');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const API_URL = `${BASE_URL}/api`;

// Test user credentials (make sure this user exists in your database)
// UPDATE THESE CREDENTIALS WITH A VALID USER FROM YOUR DATABASE
const TEST_USER = {
  email: 'demo44@yopmail.com',
  password: 'demo@123',
  userId: null,
  token: null,
  sessionId: Date.now().toString()
};

// Test card configurations
const TEST_CARDS = {
  valid: {
    cardNumber: 'tok_visa', // Use Stripe test token instead of raw card number
    expiryMonth: '12',
    expiryYear: '2025',
    cvv: '123',
    cardholderName: 'John Doe'
  },
  mastercard: {
    cardNumber: 'tok_mastercard', // Use Stripe test token for Mastercard
    expiryMonth: '12',
    expiryYear: '2025',
    cvv: '123',
    cardholderName: 'Jane Smith'
  },
  amex: {
    cardNumber: '378282246310005', // Amex (4 digit CVV)
    expiryMonth: '12',
    expiryYear: '2025',
    cvv: '1234',
    cardholderName: 'Bob Johnson'
  },
  expired: {
    cardNumber: '4242424242424242',
    expiryMonth: '12',
    expiryYear: '2020', // Expired
    cvv: '123',
    cardholderName: 'Expired Card'
  },
  invalidCvv: {
    cardNumber: '4242424242424242',
    expiryMonth: '12',
    expiryYear: '2025',
    cvv: '12', // Invalid CVV
    cardholderName: 'Invalid CVV'
  }
};

// Test addresses
const BILLING_ADDRESS = {
  firstName: 'John',
  lastName: 'Doe',
  email: '20bmiit076@gmail.com',
  phone: '+1-234-567-8900',
  address1: '123 Main Street',
  address2: 'Apt 4B',
  city: 'New York',
  state: 'NY',
  zipCode: '10001',
  country: 'US'
};

const SHIPPING_ADDRESS = {
  firstName: 'John',
  lastName: 'Doe',
  phone: '+1-234-567-8900',
  address1: '456 Oak Avenue',
  address2: '',
  city: 'Brooklyn',
  state: 'NY',
  zipCode: '11201',
  country: 'US'
};

const INVALID_BILLING_ADDRESS = {
  firstName: 'John',
  lastName: '', // Missing last name
  email: 'invalid-email', // Invalid email format
  phone: '123', // Invalid phone
  address1: '123 Main Street',
  city: 'New York',
  state: 'NY',
  zipCode: '123', // Invalid zip code
  country: 'US'
};

// Color codes for console output
const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

function logSuccess(message) {
  log(`✅ ${message}`, 'green');
}

function logError(message) {
  log(`❌ ${message}`, 'red');
}

function logInfo(message) {
  log(`ℹ️  ${message}`, 'cyan');
}

function logWarning(message) {
  log(`⚠️  ${message}`, 'yellow');
}

// Helper function to login
async function login() {
  try {
    logInfo('Logging in...');
    const response = await axios.post(`${API_URL}/v1/auth/login`, {
      email: TEST_USER.email,
      password: TEST_USER.password
    });
    
    // Handle response wrapped in 'data' field
    const responseData = response.data.data || response.data;
    
    // Extract token
    TEST_USER.token = responseData.token || response.data.token || responseData.accessToken;
    
    // Extract user ID - try multiple possible locations
    const userData = responseData.user || responseData;
    if (userData._id) {
      TEST_USER.userId = userData._id;
    } else if (userData.id) {
      TEST_USER.userId = userData.id;
    } else if (responseData.userId) {
      TEST_USER.userId = responseData.userId;
    }
    
    if (!TEST_USER.token) {
      console.log('\n❌ Token not found in response');
      console.log('Full response:', JSON.stringify(response.data, null, 2).substring(0, 1000));
      return false;
    }
    
    if (!TEST_USER.userId) {
      console.log('\n❌ User ID not found in response');
      console.log('Response data:', JSON.stringify(responseData, null, 2).substring(0, 500));
      return false;
    }
    
    logSuccess(`Logged in successfully as ${TEST_USER.email}`);
    logInfo(`User ID: ${TEST_USER.userId}`);
    logInfo(`Token: ${TEST_USER.token.substring(0, 20)}...`);
    return true;
  } catch (error) {
    logError(`Login failed: ${error.response?.data?.message || error.message}`);
    if (error.response?.data) {
      console.log('Error response:', error.response.data);
    }
    return false;
  }
}

// Helper function to add product to cart
async function addToCart(productId) {
  try {
    const response = await axios.post(`${API_URL}/cart/add`, {
      sessionId: TEST_USER.sessionId,
      userId: TEST_USER.userId,
      productId: productId,
      quantity: 1,
      selectedVariant: {
        selectedOptions: {
          ringsize: '6.5',
          metaldetail: '6747ebd7ae6e93d5e8a0e7a1'
        }
      }
    }, {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    // Update sessionId with the one returned from the backend (in case it was reassigned)
    if (response.data.sessionId) {
      TEST_USER.sessionId = response.data.sessionId;
    }
    
    logSuccess(`Added product ${productId} to cart`);
    return response.data;
  } catch (error) {
    logError(`Failed to add to cart: ${error.response?.data?.error || error.message}`);
    return null;
  }
}

// Helper function to get a product ID
async function getProductId() {
  try {
    const response = await axios.get(`${API_URL}/jewelry`);
    // Handle different response structures
    const jewelry = response.data.data || response.data.jewelry || [];
    if (jewelry && jewelry.length > 0) {
      return jewelry[0]._id;
    }
    return null;
  } catch (error) {
    logError(`Failed to get product: ${error.message}`);
    return null;
  }
}

// Helper function to create checkout request body
function createCheckoutRequest(cardDetails, paymentMethod = 'card', customBilling = null, customShipping = null) {
  const billing = customBilling || BILLING_ADDRESS;
  const shipping = customShipping || SHIPPING_ADDRESS;
  
  return {
    sessionId: TEST_USER.sessionId,
    userId: TEST_USER.userId,
    email: billing.email,
    phone: billing.phone,
    customerName: `${billing.firstName} ${billing.lastName}`,
    billingAddress: {
      firstName: billing.firstName,
      lastName: billing.lastName,
      address: billing.address1,
      apartment: billing.address2 || '',
      city: billing.city,
      state: billing.state,
      zipCode: billing.zipCode,
      country: billing.country
    },
    shippingAddress: {
      firstName: shipping.firstName,
      lastName: shipping.lastName,
      address: shipping.address1,
      apartment: shipping.address2 || '',
      city: shipping.city,
      state: shipping.state,
      zipCode: shipping.zipCode,
      country: shipping.country
    },
    cardDetails: cardDetails,
    paymentMethod: paymentMethod,
    shippingDetails: {
      estimatedDeliveryDays: 7,
      shippingMethod: 'Standard',
      shippingCost: 0
    }
  };
}

// Test 1: Successful checkout with valid card
async function testSuccessfulCheckout() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 1: Successful Checkout with Valid Card', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest(TEST_CARDS.valid), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logSuccess('Checkout completed successfully!');
    logInfo(`Order ID: ${response.data.order.orderId}`);
    logInfo(`Total: $${response.data.order.total}`);
    logInfo(`Card: ${response.data.order.cardBrand} ending in ${response.data.order.cardLast4}`);
    logInfo(`Payment Status: ${response.data.order.paymentStatus}`);
    
    return response.data;
  } catch (error) {
    logError(`Checkout failed: ${error.response?.data?.error || error.message}`);
    if (error.response?.data) {
      console.error('Error details:', error.response.data);
    }
    return null;
  }
}

// Test 2: Invalid card number validation
async function testInvalidCardNumber() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 2: Invalid Card Number Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest({ ...TEST_CARDS.valid, cardNumber: '12345' }), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logError('Should have failed with invalid card number!');
    return null;
  } catch (error) {
    if (error.response?.status === 400) {
      logSuccess('Correctly rejected invalid card number');
      logInfo(`Error message: ${error.response.data.error}`);
      return true;
    }
    logError(`Unexpected error: ${error.message}`);
    return null;
  }
}

// Test 3: Expired card validation
async function testExpiredCard() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 3: Expired Card Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest(TEST_CARDS.expired), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logError('Should have failed with expired card!');
    return null;
  } catch (error) {
    if (error.response?.status === 400) {
      logSuccess('Correctly rejected expired card');
      logInfo(`Error message: ${error.response.data.error}`);
      return true;
    }
    logError(`Unexpected error: ${error.message}`);
    return null;
  }
}

// Test 4: Invalid CVV validation
async function testInvalidCVV() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 4: Invalid CVV Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest(TEST_CARDS.invalidCvv), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logError('Should have failed with invalid CVV!');
    return null;
  } catch (error) {
    if (error.response?.status === 400) {
      logSuccess('Correctly rejected invalid CVV');
      logInfo(`Error message: ${error.response.data.error}`);
      return true;
    }
    logError(`Unexpected error: ${error.message}`);
    return null;
  }
}

// Test 5: Invalid billing address validation
async function testInvalidBillingAddress() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 5: Invalid Billing Address Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest(TEST_CARDS.valid, 'card', INVALID_BILLING_ADDRESS), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logError('Should have failed with invalid billing address!');
    return null;
  } catch (error) {
    if (error.response?.status === 400) {
      logSuccess('Correctly rejected invalid billing address');
      logInfo(`Error message: ${error.response.data.error}`);
      return true;
    }
    logError(`Unexpected error: ${error.message}`);
    return null;
  }
}

// Test 6: Mastercard payment
async function testMastercardPayment() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 6: Mastercard Payment', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  // Create new session FIRST
  TEST_USER.sessionId = Date.now().toString();
  
  // Then add product to cart with the new session
  const productId = await getProductId();
  if (productId) {
    await addToCart(productId);
  }
  
  try {
    const customBilling = {
      ...BILLING_ADDRESS,
      firstName: 'Jane',
      lastName: 'Smith'
    };
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      createCheckoutRequest(TEST_CARDS.mastercard, 'card', customBilling), {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logSuccess('Mastercard payment successful!');
    logInfo(`Order ID: ${response.data.order.orderId}`);
    logInfo(`Card: ${response.data.order.cardBrand} ending in ${response.data.order.cardLast4}`);
    
    return response.data;
  } catch (error) {
    logError(`Mastercard payment failed: ${error.response?.data?.error || error.message}`);
    return null;
  }
}

// Test 7: Missing payment method
async function testMissingPaymentMethod() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 7: Missing Payment Method Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const requestData = createCheckoutRequest(TEST_CARDS.valid);
    delete requestData.paymentMethod; // Remove payment method
    
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      requestData, {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logSuccess('Payment method defaults to card');
    return response.data;
  } catch (error) {
    logInfo(`Response: ${error.response?.data?.error || error.message}`);
    return null;
  }
}

// Test 8: Empty cart validation
async function testEmptyCart() {
  log('\n═══════════════════════════════════════════════════════', 'blue');
  log('TEST 8: Empty Cart Validation', 'blue');
  log('═══════════════════════════════════════════════════════', 'blue');
  
  try {
    const requestData = createCheckoutRequest(TEST_CARDS.valid);
    requestData.sessionId = 'empty-cart-session-' + Date.now(); // Use empty cart session
    
    const response = await axios.post(`${API_URL}/cart/checkout-with-payment`, 
      requestData, {
      headers: {
        'Authorization': `Bearer ${TEST_USER.token}`
      }
    });
    
    logError('Should have failed with empty cart!');
    return null;
  } catch (error) {
    if (error.response?.status === 400 || error.response?.status === 404) {
      logSuccess('Correctly rejected empty cart');
      logInfo(`Error message: ${error.response.data.error}`);
      return true;
    }
    logError(`Unexpected error: ${error.message}`);
    return null;
  }
}

// Main test runner
async function runTests() {
  log('\n╔═══════════════════════════════════════════════════════╗', 'cyan');
  log('║     CHECKOUT WITH PAYMENT - COMPREHENSIVE TESTS      ║', 'cyan');
  log('╚═══════════════════════════════════════════════════════╝', 'cyan');
  
  // Login first
  const loginSuccess = await login();
  if (!loginSuccess) {
    logError('Cannot proceed without login. Exiting...');
    process.exit(1);
  }
  
  // Get a product and add to cart
  logInfo('\nSetting up test cart...');
  const productId = await getProductId();
  if (!productId) {
    logError('No products found. Cannot run tests.');
    process.exit(1);
  }
  
  await addToCart(productId);
  
  // Run all tests
  const results = {
    passed: 0,
    failed: 0,
    total: 0
  };
  
  // Test 1: Successful checkout
  results.total++;
  const test1 = await testSuccessfulCheckout();
  if (test1) results.passed++; else results.failed++;
  
  // Add product again for next tests
  TEST_USER.sessionId = Date.now().toString();
  await addToCart(productId);
  
  // Test 2: Invalid card number
  results.total++;
  const test2 = await testInvalidCardNumber();
  if (test2) results.passed++; else results.failed++;
  
  // Test 3: Expired card
  results.total++;
  const test3 = await testExpiredCard();
  if (test3) results.passed++; else results.failed++;
  
  // Test 4: Invalid CVV
  results.total++;
  const test4 = await testInvalidCVV();
  if (test4) results.passed++; else results.failed++;
  
  // Test 5: Invalid billing address
  results.total++;
  const test5 = await testInvalidBillingAddress();
  if (test5) results.passed++; else results.failed++;
  
  // Test 6: Mastercard payment (add product first)
  TEST_USER.sessionId = Date.now().toString();
  await addToCart(productId);
  results.total++;
  const test6 = await testMastercardPayment();
  if (test6) results.passed++; else results.failed++;
  
  // Test 7: Missing payment method
  TEST_USER.sessionId = Date.now().toString();
  await addToCart(productId);
  results.total++;
  const test7 = await testMissingPaymentMethod();
  if (test7) results.passed++; else results.failed++;
  
  // Test 8: Empty cart
  results.total++;
  const test8 = await testEmptyCart();
  if (test8) results.passed++; else results.failed++;
  
  // Summary
  log('\n╔═══════════════════════════════════════════════════════╗', 'cyan');
  log('║                    TEST SUMMARY                       ║', 'cyan');
  log('╚═══════════════════════════════════════════════════════╝', 'cyan');
  
  log(`\nTotal Tests: ${results.total}`, 'blue');
  logSuccess(`Passed: ${results.passed}`);
  if (results.failed > 0) {
    logError(`Failed: ${results.failed}`);
  } else {
    log(`Failed: ${results.failed}`, 'green');
  }
  
  const percentage = ((results.passed / results.total) * 100).toFixed(2);
  log(`\nSuccess Rate: ${percentage}%\n`, percentage === '100.00' ? 'green' : 'yellow');
  
  process.exit(results.failed > 0 ? 1 : 0);
}

// Run tests
runTests().catch(error => {
  logError(`Fatal error: ${error.message}`);
  console.error(error);
  process.exit(1);
});
