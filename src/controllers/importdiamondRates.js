const XLSX = require('xlsx');
const models = require('../models/index');
const ApiError = require('../utils/ApiError');
const mongoose = require('mongoose');
const schema = require('../models/schema');
const { v4: uuidv4 } = require('uuid');

// Debug: Log available models
// console.log('Available models:', Object.keys(models));

// Get models from the centralized models/index.js
const ShapegemstoneDR = models.Shapegemstonedr || models.ShapegemstoneDR;
const ShapegemstoneLC = models.Shapegemstonelc || models.ShapegemstoneLC;
const DiamondRate = models.Diamondrate;

console.log('ShapegemstoneDR:', !!ShapegemstoneDR);
console.log('ShapegemstoneLC:', !!ShapegemstoneLC);
console.log('DiamondRate:', !!DiamondRate);

// Global color code mapping - Updated based on actual database records
const COLOR_CODE_MAP = {
  // From shapegemstoneDRs collection (21 documents)
  drrd: 'RED DIAMOND',
  dram: 'AMETHYST',
  draq: 'AQUAMARINE',
  drbt: 'BLUE TOPAZ',
  drbs: 'BLUE SAPPHIRE',
  drps: 'PINK SAPPHIRE',
  drws: 'WHITE SAPPHIRE',
  drbls: 'BLACK SAPPHIRE',
  drcd: 'CHAMPAGNE DIAMOND',
  drbd: 'BLUE DIAMOND',
  drbld: 'BLACK DIAMOND',
  dryd: 'YELLOW DIAMOND',
  drct: 'CITRINE',
  drpd: 'PERIDOT',
  drry: 'RUBY',
  drem: 'EMERALD',
  drmg: 'MORGANITE',
  drgn: 'GARNET',
  drtz: 'TANZANITE',
  drys: 'YELLOW SAPPHIRE',
  k: 'WHITE DIAMOND',

  // From shapegemstoneLCs collection (6 documents)
  lcps: 'PINK SAPPHIRE',
  lcws: 'WHITE SAPPHIRE',
  lcbs: 'BLUE SAPPHIRE',
  lcry: 'RUBY',
  lcem: 'EMERALD',
  cv: 'LAB WHITE DIAMOND',

  // Legacy mappings for backward compatibility
  bs: 'BLACK SAPPHIRE',
  ws: 'WHITE SAPPHIRE',
  ps: 'PINK SAPPHIRE',
  ys: 'YELLOW SAPPHIRE',
  bd: 'BLUE DIAMOND',
  rd: 'RED DIAMOND',
  bl: 'BLACK DIAMOND',
  em: 'EMERALD',
  ry: 'RUBY',
  mg: 'MORGANITE',
  pd: 'PERIDOT',
  ct: 'CITRINE',
  gn: 'GARNET',
  tz: 'TANZANITE',
  aq: 'AQUAMARINE',
  am: 'AMETHYST',
  bt: 'BLUE TOPAZ',
  cd: 'CHAMPAGNE DIAMOND',
};

exports.importDiamondRate = async (req, res, next) => {
  try {
    const { source } = req.body;
    
    if (!req.files || req.files.length === 0) {
      return next(new ApiError(400, 'No Excel file uploaded.'));
    }
    if (!['shapegemstoneDR', 'shapegemstonelc'].includes(source)) {
      return next(new ApiError(400, 'Invalid source.'));
    }

    const colorModel = source === 'shapegemstoneDR' ? ShapegemstoneDR : ShapegemstoneLC;
    const workbook = XLSX.read(req.files[0].buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });

    if (!rows || rows.length === 0) {
      return next(new ApiError(400, 'Excel file is empty or contains no data rows.'));
    }

    const headers = Object.keys(rows[0]);
    const expectedHeaders = ['shape'];
    const missingHeaders = expectedHeaders.filter(h => !headers.includes(h));

    if (missingHeaders.length > 0) {
      return next(new ApiError(400, `Missing required columns: ${missingHeaders.join(', ')}.`));
    }

    const colorHeaders = headers.filter(h => !expectedHeaders.includes(h));
    let colorDocs;
    try {
      // Direct database query to avoid model conflicts
      const correctCollectionName = source === 'shapegemstoneDR' ? 'shapegemstoneDRs' : 'shapegemstoneLCs';
      console.log('Querying collection directly:', correctCollectionName);

      const collection = mongoose.connection.db.collection(correctCollectionName);
      colorDocs = await collection.find({}).toArray();
      console.log(`Found ${colorDocs.length} color documents from ${correctCollectionName}`);

      if (colorDocs.length > 0) {
        console.log('Sample color document:', colorDocs[0].name, colorDocs[0].shapeCode);
      }

    } catch (err) {
      console.error('Error accessing color database:', err);
      return next(new ApiError(500, 'Error accessing color database.'));
    }

    const keywordToId = {};
    colorDocs.forEach(doc => {
      if (doc.name) {
        keywordToId[doc.name.trim().toUpperCase()] = doc._id;
      }
      if (doc.shapeCode) {
        keywordToId[doc.shapeCode.trim().toUpperCase()] = doc._id;
      }
    });

    const diamondTypeFull = req.headers['diamond_type'];
    const diamondTypeMap = {
      'Natural': 'N',
      'Labgrown': 'L',
      'NaturalGemStone': 'NG',
      'LabGrownGemStone': 'LG'
    };

    const diamondTypeCode = diamondTypeMap[diamondTypeFull];
    if (!diamondTypeCode) {
      return next(new ApiError(400, 'Invalid or missing diamond_type in header.'));
    }

    const entries = [];
    let processedRows = 0;
    let skippedRows = 0;

    for (const row of rows) {
      // Extract basic fields
      const shape = row.shape;
      const size = row.size;
      console.log('Processing row:', { shape, size, id: row.id });

      // Skip rows without shape
      if (!shape) {
        console.log('Skipping row - no shape');
        skippedRows++;
        continue;
      }

      let hasValidColorData = false;
      let entriesForThisRow = 0;
      
      // Process rate columns specifically (ws_rate, ry_rate, ps_rate, em_rate)
      for (const header of colorHeaders) {
        if (!header.endsWith('_rate')) {
          continue; // Only process rate columns
        }
        
        const rate = row[header];
        const rateValue = parseFloat(rate) || 0;
        
        // Get the corresponding weight column
        const colorCode = header.replace('_rate', '');
        const weightColumn = `${colorCode}_weight`;
        const weight = row[weightColumn];
        const weightValue = parseFloat(weight) || 0;
        
        // Skip only if BOTH weight and rate are 0 or invalid
        if (rateValue <= 0 && weightValue <= 0) {
          console.log(`Row ${row.id}: Skipping ${header} - both weight (${weightValue}) and rate (${rateValue}) are 0`);
          continue;
        }

        console.log(`Row ${row.id}: Valid color data found: ${colorCode} - weight: ${weightValue}, rate: ${rateValue}`);

        const colorDisplayName = COLOR_CODE_MAP[colorCode];
        if (!colorDisplayName) {
          console.warn(`Row ${row.id}: No color mapping found for color code: ${colorCode}`);
          continue;
        }

        const colorId = keywordToId[colorDisplayName.toUpperCase()];
        if (!colorId) {
          console.warn(`Row ${row.id}: Color ID not found for: ${colorDisplayName}`);
          continue;
        }

        // Generate a unique diamondRateId for each entry
        const diamondRateId = uuidv4();

        // Push the entry with dynamic weight and rate (allowing 0 values if the other has data)
        entries.push({
          diamondRateId: diamondRateId, // Fixed: use diamondRateId instead of diamondratesId
          shape: shape.trim(),
          weight: weightValue, // Use the dynamic weight (can be 0 if rate > 0)
          size: size ? size.toString().trim() : null,
          Price: rateValue, // Use the dynamic rate (can be 0 if weight > 0)
          color: colorId,
          colorModel: source,
          diamondType: diamondTypeFull,
          diamond_color_identifier: source === 'shapegemstoneDR' ? 'shapegemstoneLC' : 'shapegemstoneDR',
        });

        hasValidColorData = true;
        entriesForThisRow++;
      }
      
      console.log(`Row ${row.id}: Created ${entriesForThisRow} entries from this row`);

      if (hasValidColorData) {
        processedRows++;
      } else {
        skippedRows++;
      }
    }

    if (entries.length === 0) {
      return next(new ApiError(400, 'No valid data found to import. Please check your Excel file format and color columns.'));
    }

    // Log the entries being inserted for debugging
    console.log('Entries to insert:', entries);

    // Clean up any existing records with null diamondRateId to avoid conflicts
    try {
      await DiamondRate.deleteMany({ diamondRateId: null });
      await DiamondRate.deleteMany({ diamondRateId: { $exists: false } });
      console.log('Cleaned up records with null diamondRateId');
    } catch (cleanupErr) {
      console.warn('Could not clean up null diamondRateId records:', cleanupErr.message);
    }

    // Ensure no `null` or `undefined` diamondRateId before insertion
    entries.forEach(entry => {
      if (!entry.diamondRateId) {
        console.error('Entry without diamondRateId:', entry);
        entry.diamondRateId = uuidv4(); // Ensure a new UUID is set if missing
      }
    });

    // Inserting entries with a new unique `diamondratesId` (ensure it's unique)
    try {
      await DiamondRate.insertMany(entries);
    } catch (dbErr) {
      console.error('Database insertion error:', dbErr);
      return next(new ApiError(500, 'Failed to save diamond rate data to database.'));
    }

    return res.status(200).json({
      success: true,
      message: 'Diamond rate data imported successfully',
      processingDetails: {
        source,
        diamondType: diamondTypeFull,
        diamondTypeCode,
        file: {
          name: req.files[0].originalname,
          size: req.files[0].size
        },
        data: {
          totalRows: rows.length,
          processedRows,
          skippedRows,
          insertedEntries: entries.length,
          colorColumnsFound: colorHeaders.length,
          colorColumns: colorHeaders
        },
        summary: `Successfully processed ${processedRows} rows and inserted ${entries.length} diamond rate entries from ${source} source as ${diamondTypeFull} diamonds.`
      }
    });
  } catch (err) {
    console.error('Import Error:', err);
    return next(new ApiError(500, 'Failed to import diamond rate data.'));
  }
};

