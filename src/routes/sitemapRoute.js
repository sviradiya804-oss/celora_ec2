const express = require('express');
const router = express.Router();
const { SitemapStream, streamToPromise } = require('sitemap');
const { Readable } = require('stream');
const mongoose = require('mongoose');
const schemas = require('../models/schema'); // Adjust path if needed

// Create Jewelry model dynamically based on your nested schema
// const Jewelry = mongoose.model('Jewelry', new mongoose.Schema(schemas.jewelry.JewelryType));

router.get('/sitemap.xml', async (req, res) => {
  try {
    // Fetch all jewelry products
    // const products = await Jewelry.find();

    // Define static and dynamic URLs
    const links = [
      { url: '/', changefreq: 'daily', priority: 1.0 },
      { url: '/about', changefreq: 'monthly', priority: 0.5 },
      { url: '/contact', changefreq: 'monthly', priority: 0.5 },
      { url: '/privacy-policy', changefreq: 'monthly', priority: 0.5 },
      { url: '/terms-of-service', changefreq: 'monthly', priority: 0.5 },
      { url: '/faq', changefreq: 'monthly', priority: 0.5 },
      { url: '/blog', changefreq: 'weekly', priority: 0.7 },
      { url: '/ring-size-guide', changefreq: 'monthly', priority: 0.5 },
      { url: '/customization', changefreq: 'monthly', priority: 0.5 },

      // Dynamic product URLs
      ...products.map((p) => ({
        url: `/products/${p.slug}`,
        changefreq: 'weekly',
        priority: 0.8,
        lastmod: p.updatedOn || p.createdOn
      }))
    ];

    // Generate sitemap
    const stream = new SitemapStream({ hostname: 'https://www.test.celorajewelry.com' });
    res.header('Content-Type', 'application/xml');
    const xml = await streamToPromise(Readable.from(links).pipe(stream));
    res.send(xml.toString());
  } catch (err) {
    console.error('Error generating sitemap:', err);
    res.status(500).end();
  }
});

module.exports = router;
