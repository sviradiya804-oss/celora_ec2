// Permission  // Price Management Group
  // 'pricemanagement': ['exchangerate', 'metalPrice', 'otherPrice', 'labourcost', 'diamondmarkup', 'diamondrate'],roups Configuration
// Maps page groups to their child APIs/resources

const PAGE_GROUPS = {
  // Dashboard Group
  'dashboard': ['dashboard'],
  
  // Order Management Group  
  'ordermanagement': ['order', 'ordertracking', 'orderhistory', 'orderupdate', 'orderstatus'],
  
  // Diamonds Group
  'diamonds': ['diamond', 'helddiamond', 'shape', 'diamondimport', 'diamondexport'],
  
  // Price Management Group
  'pricemanagement': ['exchangerate', 'metalPrice', 'otherPrice', 'labourcost', 'diamondmarkup', 'diamondrate'],
  
  // Jewelry Group
  'jewelry': ['jewelry', 'jewelrystyle', 'addjewelry', 'productcategory', 'productsubcategory', 'collection'],
  
  // Product Management Group
  'productmanagement': ['category', 'subcategory', 'highlightproducts', 'inventory', 'product'],
  
  // Vendor Management Group
  'vendormanagement': ['vendor', 'kyc', 'vendorverification', 'vendordocument'],
  
  // Content Management Group
  'contentmanagement': ['faq', 'inquiry', 'banner', 'blog', 'addblog', 'bloglist', 'contactus'],
  
  // User Management Group
  'usermanagement': ['user', 'retailer', 'subscribers', 'userlist', 'role', 'permission', 'auth'],
  
  // Marketing Group
  'marketing': ['coupon', 'fulldiscount', 'topheaderintro', 'intropropup', 'promotionalstripe', 'discount'],
  
  // Configuration Group
  'configuration': ['caratsize', 'packaging', 'socialposts', 'virtualappointments', 'relation', 'occasion'],

  // Wishlist Group
  'wishlist': ['wishlist'],

  // Cart Group  
  'cart': ['cart'],

  // Payment Group
  'payment': ['payment', 'stripe', 'checkout']
};

// Reverse mapping: API/Resource -> Group
const RESOURCE_TO_GROUP = {};
Object.keys(PAGE_GROUPS).forEach(group => {
  PAGE_GROUPS[group].forEach(resource => {
    RESOURCE_TO_GROUP[resource] = group;
  });
});

// Public resources that GUEST users should have READ access to
const GUEST_PUBLIC_RESOURCES = [
  'jewelry', 'product', 'category', 'subcategory', 'collection', 'blog', 
  'faq', 'banner', 'diamond', 'shape', 'metalprice',  'otherprice',
  'highlightproducts', 'relation', 'occasion'
];

// Get group for a resource
const getGroupForResource = (resource) => {
  return RESOURCE_TO_GROUP[resource] || null;
};

// Check if resource is public for GUEST users
const isPublicResource = (resource, action = 'read') => {
  if (action !== 'read') return false;
  const normalizedResource = (resource || '').toLowerCase();
  return GUEST_PUBLIC_RESOURCES.includes(normalizedResource);
};

// Get all resources in a group
const getResourcesInGroup = (group) => {
  return PAGE_GROUPS[group] || [];
};

module.exports = {
  PAGE_GROUPS,
  RESOURCE_TO_GROUP,
  GUEST_PUBLIC_RESOURCES,
  getGroupForResource,
  isPublicResource,
  getResourcesInGroup
};
