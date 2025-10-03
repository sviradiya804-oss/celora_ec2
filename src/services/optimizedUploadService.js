const sharp = require('sharp');
const { uploadToAzureBlob } = require('./azureStorageService');

/**
 * Optimized image upload service with compression and parallel processing
 * Handles bulk uploads (70-80+ images) efficiently
 */

/**
 * Compress and optimize an image buffer
 * @param {Buffer} buffer - Original image buffer
 * @param {Object} options - Compression options
 * @returns {Promise<Buffer>} - Compressed image buffer
 */
async function compressImage(buffer, options = {}) {
  const {
    width = null,
    height = null,
    quality = 80,
    format = 'jpeg'
  } = options;

  try {
    let sharpInstance = sharp(buffer);

    // Resize if dimensions provided
    if (width || height) {
      sharpInstance = sharpInstance.resize(width, height, {
        fit: 'inside',
        withoutEnlargement: true
      });
    }

    // Apply format-specific compression
    switch (format.toLowerCase()) {
      case 'jpeg':
      case 'jpg':
        sharpInstance = sharpInstance.jpeg({ quality, progressive: true });
        break;
      case 'png':
        sharpInstance = sharpInstance.png({ quality, compressionLevel: 9 });
        break;
      case 'webp':
        sharpInstance = sharpInstance.webp({ quality });
        break;
      default:
        sharpInstance = sharpInstance.jpeg({ quality, progressive: true });
    }

    return await sharpInstance.toBuffer();
  } catch (error) {
    console.error('Image compression error:', error);
    // Return original buffer if compression fails
    return buffer;
  }
}

/**
 * Process and upload a single file with compression
 * @param {Object} file - Multer file object
 * @param {String} containerName - Azure container name
 * @param {Object} compressionOptions - Compression settings
 * @returns {Promise<String>} - Uploaded file URL
 */
async function processAndUploadFile(file, containerName, compressionOptions = {}) {
  try {
    // Compress the image
    const compressedBuffer = await compressImage(file.buffer, compressionOptions);
    
    // Upload to Azure
    const imageUrl = await uploadToAzureBlob(
      compressedBuffer,
      file.originalname,
      containerName
    );
    
    return imageUrl;
  } catch (error) {
    console.error(`Error processing file ${file.originalname}:`, error);
    throw error;
  }
}

/**
 * Upload multiple files in parallel with optimized batching
 * Processes files in batches to prevent overwhelming the system
 * @param {Array} files - Array of multer file objects
 * @param {String} containerName - Azure container name
 * @param {Object} options - Upload options
 * @returns {Promise<Array>} - Array of uploaded file URLs
 */
async function uploadMultipleFilesOptimized(files, containerName, options = {}) {
  const {
    batchSize = 10, // Process 10 files at a time
    compressionQuality = 80,
    maxWidth = 2000,
    maxHeight = 2000
  } = options;

  if (!files || files.length === 0) {
    return [];
  }

  const compressionOptions = {
    quality: compressionQuality,
    width: maxWidth,
    height: maxHeight
  };

  const results = [];
  const totalBatches = Math.ceil(files.length / batchSize);

  console.log(`Processing ${files.length} files in ${totalBatches} batches (${batchSize} files per batch)`);

  // Process files in batches
  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    const batchNumber = Math.floor(i / batchSize) + 1;
    
    console.log(`Processing batch ${batchNumber}/${totalBatches} (${batch.length} files)`);
    
    const batchPromises = batch.map(file => 
      processAndUploadFile(file, containerName, compressionOptions)
    );

    try {
      const batchResults = await Promise.all(batchPromises);
      results.push(...batchResults);
      console.log(`Batch ${batchNumber} completed successfully`);
    } catch (error) {
      console.error(`Error in batch ${batchNumber}:`, error);
      // Continue with next batch even if one fails
    }
  }

  return results;
}

/**
 * Upload files organized by field names (for jewelry with multiple image types)
 * @param {Array} files - Array of multer file objects
 * @param {Object} fieldMapping - Map of field names to their types (single/multiple)
 * @param {String} containerName - Azure container name
 * @param {Object} options - Upload options
 * @returns {Promise<Object>} - Object with field names as keys and URLs as values
 */
async function uploadFilesByFieldName(files, fieldMapping, containerName, options = {}) {
  const {
    compressionQuality = 80,
    maxWidth = 2000,
    maxHeight = 2000
  } = options;

  const uploadedFileMap = {};
  const uploadPromises = [];

  const compressionOptions = {
    quality: compressionQuality,
    width: maxWidth,
    height: maxHeight
  };

  for (const file of files) {
    const fieldName = file.fieldname;
    const fieldType = fieldMapping[fieldName];

    if (!fieldType) {
      console.warn(`Unknown field "${fieldName}" - skipping upload`);
      continue;
    }

    const promise = processAndUploadFile(file, containerName, compressionOptions)
      .then((imageUrl) => {
        if (fieldType === 'single') {
          uploadedFileMap[fieldName] = imageUrl;
        } else if (fieldType === 'multiple') {
          if (!uploadedFileMap[fieldName]) {
            uploadedFileMap[fieldName] = [];
          }
          uploadedFileMap[fieldName].push(imageUrl);
        }
      })
      .catch((error) => {
        console.error(`Failed to upload ${fieldName}:`, error);
      });

    uploadPromises.push(promise);
  }

  // Process all uploads in parallel
  await Promise.all(uploadPromises);

  return uploadedFileMap;
}

/**
 * Generate thumbnail from image buffer
 * @param {Buffer} buffer - Original image buffer
 * @param {Object} options - Thumbnail options
 * @returns {Promise<Buffer>} - Thumbnail buffer
 */
async function generateThumbnail(buffer, options = {}) {
  const {
    width = 300,
    height = 300,
    quality = 70,
    format = 'jpeg'
  } = options;

  try {
    const thumbnail = await sharp(buffer)
      .resize(width, height, {
        fit: 'cover',
        position: 'center'
      })
      .jpeg({ quality })
      .toBuffer();

    return thumbnail;
  } catch (error) {
    console.error('Thumbnail generation error:', error);
    throw error;
  }
}

module.exports = {
  compressImage,
  processAndUploadFile,
  uploadMultipleFilesOptimized,
  uploadFilesByFieldName,
  generateThumbnail
};
