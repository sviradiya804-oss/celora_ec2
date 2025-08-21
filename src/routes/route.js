const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect: authenticate } = require('../middlewares/authMiddleware.js');
const commonController = require('../controllers/commonController.js');
const { checkIndex } = require('../middlewares/checkIndex.js');
const { checkPermission } = require('../middlewares/permissionMiddleware.js');
const userController = require('../controllers/authController.js')
// Configure multer for in-memory file storage
const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

// Middleware to check for the indexName in the URL
router.use('/:indexName', checkIndex);

// Public access routes for finding data
router.get('/:indexName/:id', commonController.findOne);
router.post('/:indexName/search', commonController.find); 
router.get('/:indexName', commonController.find);

// Protected routes for creating and updating data
// The 'upload.array('images', 10)' middleware will parse multiple files.
// 'images' is the field name for the files. '10' is the maximum number of files allowed.
router.post(
  '/:indexName', 
  authenticate, 
  checkPermission('create'), 
  upload.any(), // Use multer middleware for multiple files,
  (req, res, next) => {
    // If the index is 'users', use the special controller.
    // Otherwise, use the common one.
    if (req.params.indexName === 'user') {
      return userController.createUserByAdmin(req, res, next);
    } else {
      return commonController.insert(req, res, next);
    }
  }
);

router.put(
  '/:indexName/:id', 
  authenticate, 
  checkPermission('update'), 
  upload.any(), // Use multer middleware for multiple files
  commonController.update
);
router.delete('/:indexName/:id',authenticate, checkPermission('delete'), 
(req, res, next) => {
    // If the index is 'users', use the special controller.
    // Otherwise, use the common one.
    if (req.params.indexName === 'user') {
      return userController.softDeleteUserByAdmin(req, res, next);
    } else {
      return commonController.remove(req, res, next);
    }
  },
);

module.exports = router;
