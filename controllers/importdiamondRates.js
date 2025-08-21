const XLSX = require('xlsx');
const mongoose = require('mongoose');
const schemas = require('../models/schema');
const ApiError = require('../utils/ApiError');
const path = require('path');

const shapegemstoneDR = mongoose.model('shapegemstoneDR', new mongoose.Schema(schemas.shapegemstoneDR));
const shapegemstonelc = mongoose.model('shapegemstonelc', new mongoose.Schema(schemas.shapegemstonelc));
const DiamondRate = mongoose.model('DiamondRate', new mongoose.Schema(schemas.diamondRates));
const Shape = mongoose.model('shape', new mongoose.Schema(schemas.shape));


// Global color code mapping
const COLOR_CODE_MAP = {
 bs: 'Black Sapphire (DRBLS)',
  ws: 'White Sapphire (DRWS)',
  ps: 'Pink Sapphire (DRPS)',
  ys: 'Yellow Sapphire (DRYS)',
  bd: 'Blue Diamond(DRBD)',
  rd: 'Red Diamonf(DRRD)',
  bl: 'Black Diamond(DRBLD)',
  em: 'Emerald (DREM)',
  ry: 'Ruby (DRRY)',
  k:  'White Diamond (K)',
  cv: 'Lab White Diamond (CV)',
  mg: 'Morganite (DRMG)',
  pd: 'Peridot (DRPD)',
  ct: 'Citrine(DRCT)',
  gn: 'Garnet(DRGN)',
  tz: 'Tanzanite (DRTZ)',
  aq: 'Aquamarine (DRAQ)',
  am: 'Amethyst (DRAM)',
  bt: 'Blue Topaz(DRBT)',
  cd: 'Champagne Diamond(DRCD)',
  lcbs: 'Blue Sapphire (LCBS)',
  lcps: 'Pink Sapphire (LCPS)',
  lcws: 'White Sapphire(LCWS)',
  lcry: 'Ruby(LCRY)',
  drct: 'Citrine (DRCT)',
};

exports.importDiamondRate = async (req, res, next) => {
  try {
    const { source } = req.body; // 'shapegemstoneDR' or 'shapegemstonelc'
    if (!req.files || req.files.length === 0) {
      return next(new ApiError(400, 'No Excel file uploaded.'));
    }
    if (!['shapegemstoneDR', 'shapegemstonelc'].includes(source)) {
      return next(new ApiError(400, 'Invalid source.'));
    }

    const colorModel = source === 'shapegemstoneDR' ? shapegemstoneDR : shapegemstonelc;
    const workbook = XLSX.readFile(req.files[0].path);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });

    const headers = Object.keys(rows[0]);
    const colorData = {};
    headers.forEach(header => {
      const parts = header.split('_');
      if (parts.length === 2) {
        const color = parts[0];
        const type = parts[1];
        if (!colorData[color]) {
          colorData[color] = {};
        }
        colorData[color][type] = header;
      }
    });

    // Get color documents
    const colorDocs = await colorModel.find({}, { _id: 1, like_keyword: 1 });
    const keywordToId = {};
    colorDocs.forEach(doc => {
      keywordToId[doc.like_keyword?.trim().toUpperCase()] = doc._id;
    });

    // Get shape documents
    const shapeDocs = await Shape.find({}, { _id: 1, name: 1 });
    const shapeNameToId = {};
    shapeDocs.forEach(doc => {
      shapeNameToId[doc.name?.trim().toUpperCase()] = doc._id;
    });

    // STEP 1: Get diamond_type from header and map it
const diamondTypeFull = req.headers['diamond_type']; // Ensure header key is lowercase
const diamondTypeMap = {
  'Natural': 'Natural',
  'Labgrown': 'Labgrown',
  'Natural Gem Stone': 'NaturalGemStone',
  'Lab Grown Gem Stone': 'LabGrownGemStone'
};

const diamondTypeCode = diamondTypeMap[diamondTypeFull];
if (!diamondTypeCode) {
  return next(new ApiError(400, 'Invalid or missing diamond_type in header.'));
}


    const entries = [];

    for (const row of rows) {
      const { shape, size } = row;
      const shapeId = shapeNameToId[shape?.trim().toUpperCase()];
      if (!shapeId) continue; // Skip if shape not found

      for (const colorPrefix in colorData) {
        const colorInfo = colorData[colorPrefix];
        if (colorInfo.weight && colorInfo.rate) {
          const code = COLOR_CODE_MAP[colorPrefix.trim().toUpperCase()];
          if (!code || !keywordToId[code]) continue;

          const weight = row[colorInfo.weight];
          const rate = row[colorInfo.rate];

          if (weight != null && rate != null) {
            entries.push({
              Shapename: shapeId,
              weight: weight,
              size: size,
              Price: rate,
              color: keywordToId[code],
              colorModel: source,
              diamondType: diamondTypeCode,
            });
          }
        }
      }
    }

    await DiamondRate.insertMany(entries);

    return res.status(200).json({
      message: 'Diamond rate data imported successfully.',
      insertedCount: entries.length
    });
  } catch (err) {
    console.error('Import Error:', err);
    return next(new ApiError(500, 'Failed to import diamond rate data.'));
  }
};
