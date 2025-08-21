const mongoose = require('mongoose');
const Schema = require('../models/schema.js');
const uuid = require('uuid');
const ApiError = require('../utils/ApiError');
const { uploadToAzureBlob, deleteFromAzureBlob } = require('../services/azureStorageService'); // Import the service
const updateExchangeRates = require('../utils/exchangeRateUpdater'); // Import the exchange rate updater
const logAction = require('../utils/logAction'); // Import the logging utility
const {
  sendOrderConfirmedEmail,
  sendManufacturingEmail,
  sendQualityAssuranceEmail,
  sendOutForDeliveryEmail,
  sendDeliveredEmail, sendRetailerVerificationEmail,
  sendRetailerCouponEmail
} = require('../utils/emailService'); // Import email functions

// Insert Handler
exports.insert = async (req, res, next) => {
  const indexName = req.params.indexName;
  const body = req.body;
  const isBulk = Array.isArray(body);
  const userId = req?.user?._id;
  const Model =
    mongoose.models[`${indexName}Model`] ||
    mongoose.model(`${indexName}Model`, Schema[indexName], `${indexName}s`);
  const hasSequence = Model.schema.paths['sequence'];


  try {

    if (indexName === 'blog') {
      console.log("Inserting blog");

      if (!req.files || !Array.isArray(req.files)) {
        console.log("No files or req.files is not an array.");
        return res.status(400).json({ success: false, message: "No files uploaded or invalid file format." });
      }

      let data = { ...body };  // << Important initialization

      const bannerImageFile = req.files.find(file => file.fieldname === 'bannerImage');
      const thumbnailImageFile = req.files.find(file => file.fieldname === 'thumbnailImage');
      const imagesFiles = req.files.filter(file => file.fieldname === 'images');

      if (bannerImageFile) {
        console.log("Inserting bannerImage");
        data.bannerImage = await uploadToAzureBlob(bannerImageFile.buffer, bannerImageFile.originalname, 'blog');
      }

      if (thumbnailImageFile) {
        data.thumbnailImage = await uploadToAzureBlob(thumbnailImageFile.buffer, thumbnailImageFile.originalname, 'blog');
      }

      if (imagesFiles.length > 0) {
        let content = data.content || '';
        for (let i = 0; i < imagesFiles.length; i++) {
          const file = imagesFiles[i];
          const imageUrl = await uploadToAzureBlob(file.buffer, file.originalname, 'blog');
          const placeholder = `![desc](placeholder${i + 1})`;
          const markdownImage = `![desc](${imageUrl})`;
          content = content.replace(placeholder, markdownImage);
        }
        data.content = content;
      }

      // Audit fields and IDs:
      data.createdBy = userId;
      data.updatedBy = userId;
      data.referenceId = uuid.v1();
      data.blogId = uuid.v1();
      data.createdOn = new Date().toISOString();
      data.updatedOn = new Date().toISOString();

      // Save to DB
      const Model = mongoose.models['blogModel'] || mongoose.model('blogModel', Schema['blog'], 'blogs');
      const document = new Model(data);
      const savedData = await document.save();

      if (req.user) {
        try {
          await logAction({
            userId: req.user._id,
            userEmail: req.user.email,
            userRole: req.user.role,
            action: 'create',
            collection: indexName,
            payload: savedData,
          });
          console.log("Blog insert logged successfully");
        } catch (err) {
          console.error("Blog insert logging failed:", err);
        }
      }

      return res.status(201).json({
        success: true,
        data: savedData,
        responseTimestamp: new Date().toISOString(),
      });
    }

    if (indexName === 'order') {
      body.customer = userId;
    }

    const currentSchemaImageFields = Schema._imageFields[indexName];
    //  If sequence exists in schema, DO NOT allow bulk insert
    if (isBulk && hasSequence) {
      return next(
        new ApiError(400, `"${indexName}" does not support bulk insert due to sequence handling.`)
      );
    }


    //  SINGLE INSERT (With file upload, sequence, images, etc.)
    if (!isBulk) {
      const data = { ...body };
      const currentSchemaImageFields = Schema._imageFields[indexName];

      // --- Handle File Uploads ---
      if (req.files && req.files.length > 0 && currentSchemaImageFields) {
        const uploadPromises = [];
        const uploadedFileMap = {};

        for (const file of req.files) {
          const fieldName = file.fieldname;
          const fieldType = currentSchemaImageFields[fieldName];

          if (fieldType === 'single') {
            const promise = uploadToAzureBlob(
              file.buffer,
              file.originalname,
              indexName.toLowerCase()
            ).then((imageUrl) => {
              uploadedFileMap[fieldName] = imageUrl;
            });
            uploadPromises.push(promise);
          } else if (fieldType === 'multiple') {
            if (!uploadedFileMap[fieldName]) {
              uploadedFileMap[fieldName] = [];
            }
            const promise = uploadToAzureBlob(file.buffer, file.originalname, indexName).then(
              (imageUrl) => {
                uploadedFileMap[fieldName].push(imageUrl);
              }
            );
            uploadPromises.push(promise);
          } else {
            console.warn(`Invalid field "${fieldName}" in image upload for "${indexName}"`);
          }
        }

        await Promise.all(uploadPromises);
        Object.assign(data, uploadedFileMap);
      }

      // Audit Fields
      data.createdBy = userId;
      data.updatedBy = userId;
      data.referenceId = uuid.v1();
      data[`${indexName}Id`] = uuid.v1();
      data.createdOn = new Date().toISOString();
      data.updatedOn = new Date().toISOString();

      // Sequence logic
      if (hasSequence && data.sequence === undefined) {
        const lastDoc = await Model.findOne().sort({ sequence: -1 }).limit(1);
        data.sequence = lastDoc?.sequence ? lastDoc.sequence + 1 : 1;
      }

      const document = new Model(data);
      const savedData = await document.save();

      // Special post-processing
      if (indexName === 'exchangerate') {
        await updateExchangeRates();
      }

      return res.status(201).json({
        success: true,
        data: savedData,
        responseTimestamp: new Date().toISOString()
      });
    }

    //  BULK INSERT (only if no sequence field)
    const now = new Date().toISOString();
    const bulkData = body.map((entry) => ({
      ...entry,
      createdBy: userId,
      updatedBy: userId,
      referenceId: uuid.v1(),
      [`${indexName}Id`]: uuid.v1(),
      createdOn: now,
      updatedOn: now
    }));

    const insertedDocs = await Model.insertMany(bulkData, { ordered: false }); // `ordered: false` skips failed docs

    if (indexName === 'exchangerate') {
      await updateExchangeRates();
    }

    console.log("Starting bulk insert logging");
    if (req.user) {
      try {
        await logAction({
          userId: req.user._id,
          userEmail: req.user.email,
          userRole: req.user.role,
          action: 'create',
          collection: indexName,
          payload: insertedDocs,
        });
        console.log("Bulk insert logged successfully");
      } catch (err) {
        console.error("Bulk insert logging failed:", err);
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Bulk insert successful',
      count: insertedDocs.length,
      data: insertedDocs,
      responseTimestamp: new Date().toISOString()
    });
  } catch (err) {
    next(new ApiError(err.statusCode || 500, err.message, err.errors));
  }
};

// Update Handler
// Update Handler - MODIFIED TO DELETE OLD IMAGES
exports.update = async (req, res, next) => {
  const indexName = req.params.indexName;
  const id = req.params.id;
  const data = { ...req.body };

  try {
    if (!id) {
      return next(new ApiError(400, 'Document ID is required for updates.'));
    }
    if (indexName === 'blog') {
      // 1. Get the existing document
      const Model = mongoose.models['blogModel'] || mongoose.model('blogModel', Schema['blog'], 'blogs');
      const existingDocument = await Model.findOne({
        $or: [{ blogId: id }, { referenceId: id }]
      });
      if (!existingDocument) {
        return next(new ApiError(404, 'Blog not found for updating.', { id }));
      }

      // 2. Handle bannerImage
      const bannerImageFile = req.files.find(file => file.fieldname === 'bannerImage');
      if (bannerImageFile) {
        if (existingDocument.bannerImage) {
          await deleteFromAzureBlob(existingDocument.bannerImage);
        }
        data.bannerImage = await uploadToAzureBlob(bannerImageFile.buffer, bannerImageFile.originalname, 'blog');
      }

      // 3. Handle thumbnailImage
      const thumbnailImageFile = req.files.find(file => file.fieldname === 'thumbnailImage');
      if (thumbnailImageFile) {
        if (existingDocument.thumbnailImage) {
          await deleteFromAzureBlob(existingDocument.thumbnailImage);
        }
        data.thumbnailImage = await uploadToAzureBlob(thumbnailImageFile.buffer, thumbnailImageFile.originalname, 'blog');
      }

      // 4. Handle images for Markdown content
      const imagesFiles = req.files.filter(file => file.fieldname === 'images');
      if (imagesFiles.length > 0) {
        let content = data.content || existingDocument.content || '';
        for (let i = 0; i < imagesFiles.length; i++) {
          const file = imagesFiles[i];
          const imageUrl = await uploadToAzureBlob(file.buffer, file.originalname, 'blog');
          const placeholder = `![desc](placeholder${i + 1})`;
          const markdownImage = `![desc](${imageUrl})`;
          content = content.replace(placeholder, markdownImage);
        }
        data.content = content;
      }

      // 5. Update audit fields
      if (req.user && req.user._id) {
        data.updatedBy = req.user._id;
      }
      data.updatedOn = new Date().toISOString();

      // 6. Update the document
      const updatedData = await Model.findOneAndUpdate(
        { $or: [{ blogId: id }, { referenceId: id }] },
        { $set: data },
        { new: true, runValidators: true }
      );

      return res.status(200).json(updatedData);
    }
    // Inside your existing update controller logic
    if (indexName === 'retailer') {
      const { status, couponId } = req.body;

      const Model =
        mongoose.models['retailerModel'] ||
        mongoose.model('retailerModel', Schema['retailer'], 'retailers');

      const retailer = await Model.findOne({
        $or: [{ retailerId: req.params.id }, { referenceId: req.params.id }]
      });
      try {
        if (!retailer) return res.status(404).json({ message: 'Retailer not found' });

        // Update status if provided
        if (status) {
          retailer.status = status;
          retailer.updatedOn = new Date();
          retailer.updatedBy = req.user?._id;

          if (status === 'Allowed') {
            await sendRetailerVerificationEmail(retailer.Comapnyemail, retailer.Firstname);
          }
        }

        // Assign coupon if provided
        if (couponId) {
          const coupon = await Coupon.findById(couponId);
          if (!coupon) return res.status(404).json({ message: 'Coupon not found' });

          retailer.selectedCoupon = coupon._id;

          await sendRetailerCouponEmail(
            retailer.Comapnyemail,
            retailer.Firstname,
            coupon
          );
        }

        await retailer.save();

        return res.json({ message: 'Retailer updated successfully.' });

      } catch (err) {
        console.error('Error updating retailer:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
    }


    if (indexName === 'order') {
      const Model = mongoose.models['orderModel'] || mongoose.model('orderModel', Schema['order'], 'orders');
      const existingDocument = await Model.findOne({
        $or: [{ orderId: id }, { referenceId: id }]
      });
      if (!existingDocument) {
        return next(new ApiError(404, 'Order not found for updating.', { id }));
      }

      // Fetch customer for email
      const User = mongoose.models.User || mongoose.model('User', require('../models/User').schema);
      const customer = await User.findById(existingDocument.customer);
      const email = customer?.email;
      const name = customer?.name || 'Customer';
      const emailData = {
        customerName: name,
        orderId: existingDocument.orderId || existingDocument._id,
        orderDate: new Date().toLocaleDateString(),
        trackingId: data.trackingId,
        trackingLink: data.trackingLink
      };

      // Handle file uploads for progress images
      const uploadedImageUrls = {};
      if (req.files && req.files.length > 0) {
        console.log('Files uploaded:', req.files.map(f => ({ fieldname: f.fieldname, originalname: f.originalname })));

        for (const file of req.files) {
          const fieldName = file.fieldname;

          // Check if this is a progress image field
          if (fieldName.includes('progress[') && fieldName.includes('Images')) {
            const url = await uploadToAzureBlob(file.buffer, file.originalname, 'order');

            // Parse the field name to get the stage and image type
            // Example: progress[confirmed][confirmedImages] -> confirmed, confirmedImages
            const match = fieldName.match(/progress\[([^\]]+)\]\[([^\]]+)\]/);
            if (match) {
              const stage = match[1];
              const imageType = match[2];

              if (!uploadedImageUrls[stage]) {
                uploadedImageUrls[stage] = {};
              }
              if (!uploadedImageUrls[stage][imageType]) {
                uploadedImageUrls[stage][imageType] = [];
              }
              uploadedImageUrls[stage][imageType].push(url);
            }
          }
        }
      }

      // Debug log
      console.log('Order update request body:', req.body);
      console.log('Order progress update:', data.progress);
      console.log('Current status:', existingDocument.status);
      console.log('Data object keys:', Object.keys(data));
      console.log('Uploaded image URLs:', uploadedImageUrls);
      console.log('Existing document progress:', existingDocument.progress);

      // Merge uploaded images with progress data
      if (Object.keys(uploadedImageUrls).length > 0) {
        if (!data.progress) data.progress = {};

        for (const [stage, stageData] of Object.entries(uploadedImageUrls)) {
          if (!data.progress[stage]) data.progress[stage] = {};

          for (const [imageType, imageUrls] of Object.entries(stageData)) {
            // Merge with existing images if any
            const existingImages = existingDocument.progress?.[stage]?.[imageType] || [];
            data.progress[stage][imageType] = [...existingImages, ...imageUrls];
          }
        }
      } else if (req.body.progress) {
        // If no files uploaded but progress data is provided, preserve existing images
        if (!data.progress) data.progress = {};

        for (const [stage, stageData] of Object.entries(req.body.progress)) {
          if (!data.progress[stage]) data.progress[stage] = {};

          for (const [imageType, imageUrls] of Object.entries(stageData)) {
            if (imageType.includes('Images')) {
              // Preserve existing images if no new ones uploaded
              const existingImages = existingDocument.progress?.[stage]?.[imageType] || [];
              data.progress[stage][imageType] = imageUrls.length > 0 ? imageUrls : existingImages;
            } else {
              data.progress[stage][imageType] = imageUrls;
            }
          }
        }
      }

      console.log('Final progress data after merge:', data.progress);

      let emailSent = false;
      let emailStage = null;
      let emailResult = null;

      // Check for progress updates and handle status/email
      if (data.progress && typeof data.progress === 'object') {
        // Confirmed
        if (data.progress.confirmed) {
          data.status = 'Confirmed';
          emailStage = 'Confirmed';
          try {
            emailResult = await sendOrderConfirmedEmail(email, emailData, data.progress.confirmed.confirmedImages || []);
            emailSent = true;
          } catch (err) {
            console.error('[Order][Email] Confirmed error:', err);
            emailResult = err.message;
          }
        }
        // Manufacturing
        if (data.progress.manufacturing) {
          emailStage = 'Manufacturing';
          try {
            emailResult = await sendManufacturingEmail(email, emailData, data.progress.manufacturing.manufacturingImages || []);
            emailSent = true;
          } catch (err) {
            console.error('[Order][Email] Manufacturing error:', err);
            emailResult = err.message;
          }
        }
        // Quality Assurance
        if (data.progress.qualityAssurance) {
          emailStage = 'Quality Assurance';
          try {
            emailResult = await sendQualityAssuranceEmail(email, emailData, data.progress.qualityAssurance.qualityAssuranceImages || []);
            emailSent = true;
          } catch (err) {
            console.error('[Order][Email] Quality Assurance error:', err);
            emailResult = err.message;
          }
        }
        // Out For Delivery
        if (data.progress.outForDelivery) {
          emailStage = 'Out For Delivery';
          try {
            emailResult = await sendOutForDeliveryEmail(email, emailData, data.progress.outForDelivery.outForDeliveryImages || []);
            emailSent = true;
          } catch (err) {
            console.error('[Order][Email] Out For Delivery error:', err);
            emailResult = err.message;
          }
        }
        // Delivered
        if (data.progress.delivered) {
          data.status = 'Completed';
          emailStage = 'Delivered';
          try {
            emailResult = await sendDeliveredEmail(email, emailData);
            emailSent = true;
          } catch (err) {
            console.error('[Order][Email] Delivered error:', err);
            emailResult = err.message;
          }
        }
      }

      // Log email sending
      if (emailSent && emailStage) {
        if (!data.$push) data.$push = {};
        data.$push.emailLog = {
          stage: emailStage,
          sentAt: new Date(),
          success: typeof emailResult === 'string' ? false : true,
          error: typeof emailResult === 'string' ? emailResult : undefined
        };
        console.log(`[Order][Email] ${emailStage} email sent. Result:`, emailResult);
      }
      // Only allow status to be Pending, Confirmed, or Completed
      if (data.status && !['Pending', 'Confirmed', 'Completed'].includes(data.status)) {
        data.status = existingDocument.status;
      }
    }

    const Model =
      mongoose.models[`${indexName}Model`] ||
      mongoose.model(`${indexName}Model`, Schema[indexName], `${indexName}s`);

    // 1. Retrieve the existing document to get old image URLs
    const existingDocument = await Model.findOne({
      $or: [{ [`${indexName}Id`]: id }, { referenceId: id }]
    });

    if (!existingDocument) {
      return next(new ApiError(404, 'Document not found for updating.', { id }));
    }

    if (Model.schema.paths['sequence'] && data.newIndex !== undefined) {
      const newIndex = parseInt(data.newIndex);
      const session = await mongoose.startSession();
      session.startTransaction();

      try {
        const allDocuments = await Model.find({}, { _id: 1, sequence: 1 })
          .sort({ sequence: 1 })
          .session(session);

        // Find current document index in the sorted array
        const currentIndex = allDocuments.findIndex(
          (doc) => doc._id.toString() === existingDocument._id.toString()
        );

        if (currentIndex === -1) {
          throw new Error('Document not found in sequence');
        }

        // If index hasn't changed, skip reordering
        if (currentIndex === newIndex) {
          await session.commitTransaction();
          session.endSession();
          delete data.newIndex; // Remove from data to prevent field update
        } else {
          // STEP 1: Set all sequences to negative values to avoid unique constraint conflicts
          const tempUpdatePromises = allDocuments.map((doc, index) => {
            return Model.updateOne(
              { _id: doc._id },
              { $set: { sequence: -(index + 1) } },
              { session }
            );
          });
          await Promise.all(tempUpdatePromises);

          // STEP 2: Reorder the array
          const documentToMove = allDocuments.splice(currentIndex, 1)[0];
          allDocuments.splice(newIndex, 0, documentToMove);

          // STEP 3: Set final positive sequences
          const finalUpdatePromises = allDocuments.map((doc, index) => {
            return Model.updateOne(
              { _id: doc._id },
              { $set: { sequence: index + 1 } },
              { session }
            );
          });
          await Promise.all(finalUpdatePromises);

          await session.commitTransaction();
          session.endSession();

          // Remove newIndex from data and update sequance
          delete data.newIndex;
          data.sequence = newIndex + 1;
        }
      } catch (e) {
        await session.abortTransaction();
        session.endSession();
        return next(new ApiError(500, 'Sequence reordering failed: ' + e.message));
      }
    }

    const currentSchemaImageFields = Schema._imageFields ? Schema._imageFields[indexName] : null;
    const deletePromises = []; // Array to store promises for deleting old blobs

    // Handle file uploads based on schema definition
    if (req.files && req.files.length > 0 && currentSchemaImageFields) {
      const uploadPromises = [];
      const uploadedFileMap = {}; // To store the newly uploaded URLs keyed by field name

      for (const file of req.files) {
        const fieldName = file.fieldname;

        if (currentSchemaImageFields.hasOwnProperty(fieldName)) {
          const fieldType = currentSchemaImageFields[fieldName];

          if (fieldType === 'single') {
            // If a new single image is uploaded for this field,
            // queue the old one for deletion (if it exists)
            if (existingDocument[fieldName] && typeof existingDocument[fieldName] === 'string') {
              deletePromises.push(deleteFromAzureBlob(existingDocument[fieldName]));
            }
            const promise = uploadToAzureBlob(file.buffer, file.originalname, indexName).then(
              (imageUrl) => {
                uploadedFileMap[fieldName] = imageUrl;
              }
            );
            uploadPromises.push(promise);
          } else if (fieldType === 'multiple') {
            // If new images are uploaded for a multiple field,
            // queue ALL old images in that array for deletion (if they exist)
            if (Array.isArray(existingDocument[fieldName])) {
              existingDocument[fieldName].forEach((oldUrl) => {
                if (typeof oldUrl === 'string') {
                  deletePromises.push(deleteFromAzureBlob(oldUrl));
                }
              });
            }
            if (!uploadedFileMap[fieldName]) {
              uploadedFileMap[fieldName] = [];
            }
            const promise = uploadToAzureBlob(file.buffer, file.originalname, indexName).then(
              (imageUrl) => {
                uploadedFileMap[fieldName].push(imageUrl);
              }
            );
            uploadPromises.push(promise);
          }
        } else {
          console.warn(
            `[Update] Uploaded file with fieldname "${fieldName}" not recognized as an image field for schema "${indexName}".`
          );
        }
      }

      await Promise.all(uploadPromises); // Wait for all new uploads to complete
      Object.assign(data, uploadedFileMap); // Merge new image URLs into data
    }

    // IMPORTANT: Wait for all deletions to complete AFTER new uploads are successful
    // This prevents data loss if new upload fails but old image is already deleted.
    // However, if new upload succeeds but delete fails, you'll have orphaned blobs.
    // Consider error handling and retry mechanisms for production.
    await Promise.all(deletePromises);
    if (req.user && req.user._id) {
      data.updatedBy = req.user.id;
    }
    data.updatedOn = new Date().toISOString();
    // Update the document
    const updateOps = { $set: data };
    if (data.$push) updateOps.$push = data.$push;

    const updatedData = await Model.findOneAndUpdate(
      { $or: [{ [`${indexName}Id`]: id }, { referenceId: id }] },
      updateOps,
      { new: true, runValidators: true }
    );

    // No need for this check here, it's done earlier:
    // if (!updatedData) {
    //   return next(new ApiError(404, 'Document not found for updating.', { id }));
    // }
    if (indexName === 'exchangerate') {
      await updateExchangeRates();
    }

    if (req.user) {
      try {
        console.log(`Logging update ${indexName} by user ${req.user._id}`);
        await logAction({
          userId: req.user._id,
          userEmail: req.user.email,
          userRole: req.user.role,
          action: 'update',
          collection: indexName,
          payload: updatedData,
        });
        console.log('Logged update successfully');
      } catch (err) {
        console.error('Logging update failed:', err);
      }
    }

    res.status(200).json(updatedData);
  } catch (err) {
    next(new ApiError(err.statusCode || 500, err.message));
  }
};



// Find One Handler
exports.findOne = async (req, res, next) => {
  const indexNameParam = req.params.indexName;
  const id = req.params.id;

  let indexName = indexNameParam;
  if (indexName === 'helddiamond') indexName = 'diamond';
  if (indexName === 'product') indexName = 'jewelry';

  try {
    const Model =
      mongoose.models[`${indexName}Model`] ||
      mongoose.model(`${indexName}Model`, Schema[indexName], `${indexName}s`);

    const allowedFields = Object.keys(Model.schema.paths);

    // Build the query based on field availability
    const query = {
      $or: [{ [`${indexName}Id`]: id }, { referenceId: id }]
    };

    // Only add `isDeleted: false` if field exists
    if (allowedFields.includes('isDeleted')) {
      query.$or = [
        { $and: [{ [`${indexName}Id`]: id }, { $or: [{ isDeleted: false }, { isDeleted: { $exists: false } }] }] },
        { $and: [{ referenceId: id }, { $or: [{ isDeleted: false }, { isDeleted: { $exists: false } }] }] }
      ];
    }

    const document = await Model.findOne(query);

    if (!document) {
      return next(new ApiError(404, 'Document not found', { id }));
    }

    res.status(200).json(document);
  } catch (err) {
    next(new ApiError(500, err.message));
  }
};

// Find All or Filtered Documents Handler - MODIFIED FOR PAGINATION
exports.find = async (req, res, next) => {
  let indexName = req.params.indexName;
  const query = Object.keys(req.body).length > 0 ? req.body : req.query;
  try {
    if (indexName === 'helddiamond') {
      indexName = 'diamond';
    }
    if (indexName === 'product') {
      indexName = 'jewelry';
    }
    const Model = mongoose.models[`${indexName}Model`] || mongoose.model(`${indexName}Model`, Schema[indexName], `${indexName}s`);
    const allowedFields = Object.keys(Model.schema.paths);
    const {
      page = 1,
      limit = 10,
      sortBy,
      sortOrder = 'desc',
      fromDate,
      toDate,
      searchField,
      search,
      globalSearch, // global text/price/cad search
      priceSort, // new: "lowToHigh" / "highToLow"
      minPrice, // new: filter
      maxPrice,
      ...restFilters
    } = query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Sorting logic
    let effectiveSortField = '_id';
    let sortDirection = sortOrder === 'asc' ? 1 : -1;
    if (priceSort === 'lowToHigh') {
      effectiveSortField = 'price';
      sortDirection = 1;
    } else if (priceSort === 'highToLow') {
      effectiveSortField = 'price';
      sortDirection = -1;
    } else if (sortBy && allowedFields.includes(sortBy)) {
      effectiveSortField = sortBy;
    } else if (allowedFields.includes('createdOn')) {
      effectiveSortField = 'createdOn';
    }
    const sortOptions = { [effectiveSortField]: sortDirection };

    // Initial filter query
    const filterQuery = {};


    // -------------------------
    // ENHANCED DYNAMIC FILTERS WITH RANGE SUPPORT
    // -------------------------
    for (const [field, value] of Object.entries(restFilters)) {
      if (!allowedFields.includes(field)) {
        console.warn(`Field "${field}" not found in schema, skipping...`);
        continue;
      }

      // Skip empty values
      if (value === undefined || value === null || value === '') {
        continue;
      }

      const fieldType = Model.schema.paths[field]?.instance;

      // Handle range objects { from, to }
      if (typeof value === "object" && value !== null && !Array.isArray(value) &&
        ("from" in value || "to" in value)) {

        filterQuery[field] = {};

        // Handle 'from' value (greater than or equal)
        if (value.from !== undefined && value.from !== null && value.from !== '') {
          if (fieldType === 'Date') {
            const fromDate = new Date(value.from);
            if (!isNaN(fromDate)) {
              filterQuery[field]["$gte"] = fromDate;
            }
          } else if (fieldType === 'Number') {
            const fromNum = Number(value.from);
            if (!isNaN(fromNum)) {
              filterQuery[field]["$gte"] = fromNum;
            }
          } else {
            // String or other types
            filterQuery[field]["$gte"] = value.from;
          }
        }

        // Handle 'to' value (less than or equal)
        if (value.to !== undefined && value.to !== null && value.to !== '') {
          if (fieldType === 'Date') {
            const toDate = new Date(value.to);
            if (!isNaN(toDate)) {
              filterQuery[field]["$lte"] = toDate;
            }
          } else if (fieldType === 'Number') {
            const toNum = Number(value.to);
            if (!isNaN(toNum)) {
              filterQuery[field]["$lte"] = toNum;
            }
          } else {
            // String or other types
            filterQuery[field]["$lte"] = value.to;
          }
        }

        // If no valid range conditions were added, remove the field
        if (Object.keys(filterQuery[field]).length === 0) {
          delete filterQuery[field];
        }
      }
      // Handle array values (IN operator)
      else if (Array.isArray(value) && value.length > 0) {
        filterQuery[field] = { $in: value };
      }
      // Handle exact match
      else {
        // For string fields, check if it should be regex or exact match
        if (fieldType === 'String' && typeof value === 'string' && value.includes('*')) {
          // Wildcard search: convert * to regex
          const regexPattern = value.replace(/\*/g, '.*');
          filterQuery[field] = { $regex: regexPattern, $options: 'i' };
        } else {
          filterQuery[field] = value;
        }
      }
    }

    // -------------------------
    // Date Range Filtering (legacy support)
    // -------------------------
    // Include documents where isDeleted is false or not present
    // Include documents where isDeleted is false or not present
    if (allowedFields.includes('isDeleted')) {
      filterQuery.$or = [
        { isDeleted: false },
        { isDeleted: { $exists: false } }
      ];
      filterQuery.$or = [
        { isDeleted: false },
        { isDeleted: { $exists: false } }
      ];
    }

    // Apply exact match filters
    for (const [key, value] of Object.entries(restFilters)) {
      if (allowedFields.includes(key)) {
        filterQuery[key] = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : value;
      }
    }

    // Date range filter
    const dateField = allowedFields.includes('createdOn') ? 'createdOn' : '_id';
    if (fromDate || toDate) {
      // Only add if not already filtered by dynamic filters
      if (!filterQuery[dateField]) {
        const dateFilter = {};
        if (fromDate) {
          const fromDateObj = new Date(fromDate);
          if (!isNaN(fromDateObj)) {
            dateFilter.$gte = fromDateObj;
          }
        }
        if (toDate) {
          const toDateObj = new Date(toDate);
          if (!isNaN(toDateObj)) {
            dateFilter.$lte = toDateObj;
          }
        }
        if (Object.keys(dateFilter).length > 0) {
          filterQuery[dateField] = dateFilter;
        }
      }
    }

    // -------------------------
    // Field-specific search
    // -------------------------
    if (searchField && search) {
      if (!allowedFields.includes(searchField)) {
        return next(
          new ApiError(
            400,
            `Invalid searchField "${searchField}". Allowed fields: ${allowedFields.join(', ')}`
          )
        );
      }

      // Override any existing filter for this field when doing specific search
      filterQuery[searchField] = { $regex: search, $options: 'i' };
    }

    // -------------------------
    // Global search (string + numeric fields)
    // -------------------------
    if (globalSearch && typeof globalSearch === 'string' && globalSearch.trim()) {
      const searchTerm = globalSearch.trim();
      // Global search
      if (globalSearch && typeof globalSearch === 'string') {
        const orConditions = [];

        allowedFields.forEach((field) => {
          const fieldType = Model.schema.paths[field]?.instance;

          // Text search for string fields
          if (fieldType === 'String') {
            orConditions.push({
              [field]: { $regex: searchTerm, $options: 'i' }
            });
          }

          // Numeric search with tolerance for number fields
          if (fieldType === 'Number' && !isNaN(Number(searchTerm))) {
            const numVal = Number(searchTerm);

            // For price and carat fields, use smaller tolerance
            if (field === 'price' || field === 'carats') {
              const tolerance = field === 'price' ? 50 : 0.1;
              orConditions.push({
                [field]: {
                  $gte: numVal - tolerance,
                  $lte: numVal + tolerance
                }
              });
            } else {
              // For other numeric fields, exact match
              orConditions.push({ [field]: numVal });
            }
          }

          // Exact match for ObjectId fields (like _id)
          if (fieldType === 'ObjectId' && mongoose.Types.ObjectId.isValid(searchTerm)) {
            orConditions.push({ [field]: new mongoose.Types.ObjectId(searchTerm) });
          }
          if (field === 'price' && !isNaN(Number(globalSearch))) {
            const numVal = Number(globalSearch);
            orConditions.push({ [field]: { $gte: numVal - 100, $lte: numVal + 100 } });
          }
        });
        if (orConditions.length > 0) {
          // If there are existing filters, combine with AND logic
          if (Object.keys(filterQuery).length > 0) {
            filterQuery.$and = [
              { ...filterQuery },
              { $or: orConditions }
            ];
            // Clear the root level filters since they're now in $and
            Object.keys(filterQuery).forEach(key => {
              if (key !== '$and') delete filterQuery[key];
            });
          } else {
            filterQuery.$or = orConditions;
          }
          filterQuery.$or = [...(filterQuery.$or || []), ...orConditions];
          filterQuery.$or = [...(filterQuery.$or || []), ...orConditions];
        }
      }

      // -------------------------
      // Legacy price filtering (backward compatibility)
      // -------------------------
      if ((minPrice || maxPrice) && !filterQuery.price) {
        // Price filter
        if (minPrice || maxPrice) {
          filterQuery.price = {};
          if (minPrice && !isNaN(Number(minPrice))) {
            filterQuery.price.$gte = Number(minPrice);
          }
          if (maxPrice && !isNaN(Number(maxPrice))) {
            filterQuery.price.$lte = Number(maxPrice);
          }

          // Remove empty price filter
          if (Object.keys(filterQuery.price).length === 0) {
            delete filterQuery.price;
          }
        }

        console.log("Final filterQuery:", JSON.stringify(filterQuery, null, 2));

        // -------------------------
        // Execute Query with Error Handling
        // -------------------------
        try {
          // Get total count for pagination
          const totalCount = await Model.countDocuments(filterQuery);

          // Get paginated results
          const documents = await Model.find(filterQuery)
            .sort(sortOptions)
            .skip(skip)
            .limit(parseInt(limit))
            .lean(); // Use lean() for better performance when you don't need mongoose documents

          // Calculate pagination info
          const totalPages = Math.ceil(totalCount / parseInt(limit));
          const hasNextPage = parseInt(page) < totalPages;
          const hasPrevPage = parseInt(page) > 1;

          res.status(200).json({
            success: true,
            data: documents,

            page: parseInt(page),
            limit: parseInt(limit),
            totalPages,
            totalResults: totalCount,
            hasNextPage,
            hasPrevPage,
            nextPage: hasNextPage ? parseInt(page) + 1 : null,
            prevPage: hasPrevPage ? parseInt(page) - 1 : null,


            filters: {
              applied: Object.keys(filterQuery).length > 0 ? filterQuery : null,
              sortBy: effectiveSortField,
              sortOrder: sortDirection === 1 ? 'asc' : 'desc'
            }
          });
        } catch (err) {
          next(new ApiError(500, err.message));
        }

    }
  }



} catch (err) {
  next(new ApiError(500, err.message));
}
};
    // Delete Handler
    exports.remove = async (req, res, next) => {
      const indexName = req.params.indexName;
      const id = req.params.id;

      try {
        if (!id) {
          return next(new ApiError(400, 'Document ID is required for deletion.'));
        }

        if (indexName === 'blog') {
          const Model = mongoose.models['blogModel'] || mongoose.model('blogModel', Schema['blog'], 'blogs');
          const document = await Model.findOne({
            $or: [{ blogId: id }, { referenceId: id }]
          });
          if (!document) {
            return next(new ApiError(404, 'Blog not found.', { id }));
          }

          const deletePromises = [];

          // Delete bannerImage and thumbnailImage from Azure
          if (document.bannerImage) {
            deletePromises.push(deleteFromAzureBlob(document.bannerImage));
          }
          if (document.thumbnailImage) {
            deletePromises.push(deleteFromAzureBlob(document.thumbnailImage));
          }

          // Delete images embedded in Markdown content
          if (document.content) {
            const regex = /!\[.*?\]\((.*?)\)/g;
            let match;
            while ((match = regex.exec(document.content)) !== null) {
              const url = match[1];
              // Only delete if it's an Azure blob URL (optional safety check)
              if (url.includes('celora4images.blob.core.windows.net/blog/')) {
                deletePromises.push(deleteFromAzureBlob(url));
              }
            }
          }

          await Promise.all(deletePromises);

          await Model.deleteOne({
            $or: [{ blogId: id }, { referenceId: id }]
          });

          if (req.user) {
            try {
              console.log(`Logging delete blog by user ${req.user._id}`);
              await logAction({
                userId: req.user._id,
                userEmail: req.user.email,
                userRole: req.user.role,
                action: 'delete',
                collection: 'blog',
                payload: { oldData: document },
              });
              console.log('Logged blog deletion successfully');
            } catch (err) {
              console.error('Logging blog deletion failed:', err);
            }
          }

          return res.status(200).json({
            message: 'Blog and all associated images deleted successfully.',
            id
          });
        }

        const Model =
          mongoose.models[`${indexName}Model`] ||
          mongoose.model(`${indexName}Model`, Schema[indexName], `${indexName}s`);

        const session = await mongoose.startSession();
        session.startTransaction();

        try {
          const document = await Model.findOne({
            $or: [{ [`${indexName}Id`]: id }, { referenceId: id }]
          }).session(session);

          if (!document) {
            await session.abortTransaction();
            session.endSession();
            return next(new ApiError(404, 'Document not found.', { id }));
          }

          const deletePromises = [];
          const currentSchemaImageFields = Schema._imageFields ? Schema._imageFields[indexName] : null;

          if (currentSchemaImageFields) {
            for (const [field, type] of Object.entries(currentSchemaImageFields)) {
              const value = document[field];
              if (type === 'single' && typeof value === 'string') {
                deletePromises.push(deleteFromAzureBlob(value));
              } else if (type === 'multiple' && Array.isArray(value)) {
                for (const url of value) {
                  if (typeof url === 'string') {
                    deletePromises.push(deleteFromAzureBlob(url));
                  }
                }
              }
            }
          }

          await Promise.all(deletePromises);

          // Get the sequence of the document to be deleted
          const deletedSequence = document.sequence;

          // Delete the document
          await Model.deleteOne({
            $or: [{ [`${indexName}Id`]: id }, { referenceId: id }]
          }).session(session);

          if (req.user) {
            try {
              console.log(`Logging delete ${indexName} by user ${req.user._id}`);
              await logAction({
                userId: req.user._id,
                userEmail: req.user.email,
                userRole: req.user.role,
                action: 'delete',
                collection: indexName,
                payload: document,
              });
              console.log('Logged deletion successfully');
            } catch (err) {
              console.error('Logging deletion failed:', err);
            }
          }

          if (Model.schema.paths['sequence'] && deletedSequence !== undefined) {
            await Model.updateMany(
              { sequence: { $gt: deletedSequence } },
              { $inc: { sequence: -1 } },
              { session }
            );
          }

          await session.commitTransaction();
          session.endSession();

          res.status(200).json({
            message: 'Document and associated media deleted successfully.',
            id
          });
        } catch (err) {
          await session.abortTransaction();
          session.endSession();
          return next(new ApiError(err.statusCode || 500, err.message));
        }
      } catch (err) {
        next(new ApiError(err.statusCode || 500, err.message));
      }
    };