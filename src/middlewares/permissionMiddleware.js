const mongoose = require('mongoose');
const ErrorResponse = require('../utils/errorResponse');
const User = require('../models/User');

//  Safe way to import Role model without causing OverwriteModelError
const Role = mongoose.models.Role || mongoose.model('Role', require('../models/Role').schema);

const checkRolePermission = (...roles) => {
  console.log(roles, 'roles in checkRolePermission middleware');
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ErrorResponse(`Access denied for role: ${req.user?.role || 'none'}`, 403));
    }
    next();
  };
};

const checkPermission = (action) => {
  return async (req, res, next) => {
    try {
      console.log('---- checkPermission middleware start ----');

      let user = req.user;

      // 🧑‍💻 If no logged-in user, treat as GUEST
      if (!user) {
        console.log('No user logged in, treating as GUEST');
        const guestRole = await Role.findOne({ name: 'GUEST' });
        if (!guestRole) {
          return res.status(403).json({ message: 'Access denied: GUEST role not defined' });
        }
        user = {
          _id: null,
          role: guestRole
        };
      } else {
        // 👤 Logged-in user – fetch from DB with populated role
        const populatedUser = await User.findById(user._id).populate('role');
        if (!populatedUser) {
          return res.status(401).json({ message: 'Unauthorized: User not found' });
        }

        // 👻 If user exists but has no role, fallback to GUEST
        if (!populatedUser.role) {
          console.log('User has no role assigned, fallback to GUEST');
          const guestRole = await Role.findOne({ name: 'GUEST' });
          if (!guestRole) {
            return res.status(403).json({ message: 'Access denied: GUEST role not defined' });
          }
          populatedUser.role = guestRole;
        }

        user = populatedUser;
      }

      // 📦 Get the resource from request params
      const resource = req.params.indexName;
      console.log('Resource from req.params.indexName:', resource);
      console.log(user.role.permissions, 'User role permissions');
      const rolePermissions = user.role?.permissions;

      if (!Array.isArray(rolePermissions)) {
        return res.status(403).json({ message: 'Forbidden: Role permissions invalid or missing' });
      }

      //  Check if role allows action on resource
      const allowed = rolePermissions.some((permission) => {
        const matchResource = permission.resource === resource;
        const matchAction =
          Array.isArray(permission.actions) && permission.actions.includes(action);
        return matchResource && matchAction;
      });

      if (!allowed) {
        return res.status(403).json({ message: 'Forbidden: You don’t have permission.' });
      }

      console.log('Permission granted. Proceeding to next middleware');
      next();
    } catch (error) {
      console.error('Error in checkPermission middleware:', error);
      return res.status(500).json({ message: 'Internal server error' });
    }
  };
};

module.exports = { checkRolePermission, checkPermission };
