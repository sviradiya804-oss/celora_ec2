const jwt = require('jsonwebtoken');
const User = require('../models/User');
const mongoose = require('mongoose');
const Role = require('../models/Role');

// HTTP method to action mapping
const methodToActionMap = {
  GET: 'read',
  POST: 'create',
  PUT: 'update',
  PATCH: 'update',
  DELETE: 'delete',
};

exports.protect = async (req, res, next) => {
  const action = methodToActionMap[req.method];
  const resource = req.params.indexName;

  try {
    // 🔓 Try to find 'GUEST' role and check if it has permission for this resource + action
    const guestRole = await Role.findOne({ name: 'GUEST' });

    const isPublic = guestRole?.permissions?.some((permission) => {
      return (
        permission.resource === resource &&
        Array.isArray(permission.actions) &&
        permission.actions.includes(action)
      );
    });

    if (isPublic) {
      console.log(`[Auth] Public route: ${req.method} ${req.path} bypassed`);
      return next(); // skip JWT verification
    }

    // 🔐 Proceed with normal auth for non-public routes
    let token;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) return res.status(401).json({ message: 'Not authorized' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).populate('role').select('-password');

    if (!req.user) {
      return res.status(401).json({ message: 'User not found' });
    }

    next();
  } catch (err) {
    console.error('[Auth Error]', err);
    return res.status(401).json({ message: 'Token failed or unauthorized' });
  }
};

// Export authenticate as an alias for protect
exports.authenticate = exports.protect;
