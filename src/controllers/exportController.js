const mongoose = require('mongoose');
const XLSX = require('xlsx');
const path = require('path');
const ExcelJS = require('exceljs');
const Schema = require('../models/schema');
const logAction = require('../utils/logAction'); // Import the logging utility
const formatDocument = require('../utils/formatDocument');

exports.exportData = async (req, res, next) => {
  try {
    const { indexName, ids, fromDate, toDate } = req.body;

    if (!indexName) {
      return res.status(400).json({ message: 'indexName is required.' });
    }

    // Handle Diamond template export
    if (indexName === 'diamond') {
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ message: 'Please provide an array of IDs to export.' });
      }

      const workbook = new ExcelJS.Workbook();
      const templatePath = path.join(__dirname, '../templates/DiamondDataSheet.xlsx');
      await workbook.xlsx.readFile(templatePath);

      const worksheet = workbook.getWorksheet(1);

      const Diamond =
        mongoose.models.Diamond || mongoose.model('Diamond', Schema.diamond, 'diamonds');
      const diamonds = await Diamond.find({ _id: { $in: ids } }).lean();

      if (!diamonds.length) {
        return res.status(404).json({ message: 'No records found for the selected IDs.' });
      }

      diamonds.forEach((diamond) => {
        worksheet.addRow([
          diamond._id,
          diamond.Image_link,
          diamond.Video_link,
          diamond.stone_no,
          diamond.lab,
          diamond.carat,
          diamond.color,
          diamond.clarity,
          diamond.rap,
          diamond.value,
          diamond.discount,
          diamond['price/ct'],
          diamond.amount,
          diamond.cut,
          diamond.polish,
          diamond.symmetry,
          diamond.fluorescence,
          diamond.comment,
          diamond.location,
          diamond.identify,
          diamond.length,
          diamond.width,
          diamond.culet,
          diamond.diamond_creator,
          diamond.Discount_amount
        ]);
      });

      // ✅ Log diamond export
      // Example logAction call:
        await logAction({
          userId: req.user._id,
          userEmail: req.user.email,
          userRole: req.user.role,
          action: 'export',
          collection: 'diamond', // use 'diamond' in diamond case
          documentId: null,      // null or a string list if appropriate
          changes: {
            exportedCount: documents.length,
            idsExported: ids || [],
            dateFilter: { fromDate, toDate }
          },
          ip: req.ip,
          userAgent: req.headers['user-agent'],
        });


      res.setHeader('Content-Disposition', 'attachment; filename=SelectedDiamondData.xlsx');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      await workbook.xlsx.write(res);
      return res.end();
    }

    // Dynamic model export
    const schemaDefinition = Schema[indexName];
    if (!schemaDefinition) {
      return res.status(400).json({ message: `Invalid indexName: ${indexName}` });
    }

    const Model =
      mongoose.models[`${indexName}Model`] ||
      mongoose.model(`${indexName}Model`, schemaDefinition, `${indexName}s`);

    const filter = {};

    if (Array.isArray(ids) && ids.length > 0) {
      filter._id = { $in: ids };
    }

    const dateField = 'createdOn';
    if (fromDate || toDate) {
      filter[dateField] = {};
      if (fromDate) filter[dateField].$gte = new Date(fromDate);
      if (toDate) filter[dateField].$lte = new Date(toDate);
    }

    const documentsRaw = await Model.find(filter).lean();

    if (!documentsRaw.length) {
      return res.status(404).json({ message: 'No records found to export.' });
    }

  
    const documents = documentsRaw.map(formatDocument);

    const worksheet = XLSX.utils.json_to_sheet(documents);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Export');

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });


      // ✅ Log non-diamond export
      if (req.user) {
        await logAction({
          userId: req.user._id,
          userEmail: req.user.email,
          userRole: req.user.role,
          action: 'EXPORT',
          collection: indexName,
          documentId: null,
          changes: {
            exportedCount: diamonds.length,
            idsExported: ids
          },
          ip: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }

    res.setHeader('Content-Disposition', `attachment; filename=${indexName}_export.xlsx`);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    return res.send(buffer);
  } catch (err) {
    console.error('Export error:', err);
    next(err);
  }
};
