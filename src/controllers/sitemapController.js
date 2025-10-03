const mongoose = require('mongoose');
const Schema = require('../models/schema');

/**
 * Dynamic Sitemap Controller
 * Generates sitemap.xml with all jewelry and blog slugs
 * Optimized for SEO and search engine ranking
 */

/**
 * Get all active jewelry items with slugs
 * @returns {Promise<Array>} - Array of jewelry items with slug and update date
 */
async function getJewelryItems() {
  try {
    const JewelryModel =
      mongoose.models['jewelryModel'] ||
      mongoose.model('jewelryModel', Schema['jewelry'], 'jewelrys');

    const jewelryItems = await JewelryModel.find(
      {
        isDeleted: { $ne: true },
        slug: { $exists: true, $ne: null, $ne: '' }
      },
      {
        slug: 1,
        updatedOn: 1,
        createdOn: 1,
        _id: 0
      }
    )
      .sort({ updatedOn: -1 })
      .lean();

    return jewelryItems.map((item) => ({
      slug: item.slug,
      lastmod: item.updatedOn || item.createdOn,
      changefreq: 'weekly',
      priority: 0.8
    }));
  } catch (error) {
    console.error('Error fetching jewelry items for sitemap:', error);
    return [];
  }
}

/**
 * Get all active blog posts with slugs
 * @returns {Promise<Array>} - Array of blog posts with slug and update date
 */
async function getBlogPosts() {
  try {
    const BlogModel =
      mongoose.models['blogModel'] ||
      mongoose.model('blogModel', Schema['blog'], 'blogs');

    const blogPosts = await BlogModel.find(
      {
        isDeleted: { $ne: true },
        isActive: true,
        slug: { $exists: true, $ne: null, $ne: '' }
      },
      {
        slug: 1,
        updatedOn: 1,
        createdOn: 1,
        _id: 0
      }
    )
      .sort({ updatedOn: -1 })
      .lean();

    return blogPosts.map((post) => ({
      slug: post.slug,
      lastmod: post.updatedOn || post.createdOn,
      changefreq: 'monthly',
      priority: 0.7
    }));
  } catch (error) {
    console.error('Error fetching blog posts for sitemap:', error);
    return [];
  }
}

/**
 * Generate sitemap XML
 * @returns {Promise<String>} - XML string for sitemap
 */
async function generateSitemap() {
  const baseUrl = 'https://celorajewelry.com';
  
  // Static pages
  const staticPages = [
    { url: '/', changefreq: 'daily', priority: 1.0 },
    { url: '/about', changefreq: 'monthly', priority: 0.6 },
    { url: '/contact', changefreq: 'monthly', priority: 0.6 },
    { url: '/shop', changefreq: 'daily', priority: 0.9 },
    { url: '/engagement-rings', changefreq: 'weekly', priority: 0.9 },
    { url: '/wedding-bands', changefreq: 'weekly', priority: 0.9 },
    { url: '/pendants', changefreq: 'weekly', priority: 0.8 },
    { url: '/earrings', changefreq: 'weekly', priority: 0.8 },
    { url: '/bracelets', changefreq: 'weekly', priority: 0.8 },
    { url: '/blog', changefreq: 'weekly', priority: 0.7 },
    { url: '/customization', changefreq: 'monthly', priority: 0.7 },
    { url: '/ring-size-guide', changefreq: 'monthly', priority: 0.5 },
    { url: '/privacy-policy', changefreq: 'yearly', priority: 0.3 },
    { url: '/terms-of-service', changefreq: 'yearly', priority: 0.3 },
    { url: '/faq', changefreq: 'monthly', priority: 0.5 }
  ];

  // Fetch dynamic content
  const [jewelryItems, blogPosts] = await Promise.all([
    getJewelryItems(),
    getBlogPosts()
  ]);

  console.log(`Sitemap: Found ${jewelryItems.length} jewelry items and ${blogPosts.length} blog posts`);

  // Build XML
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  // Add static pages
  staticPages.forEach((page) => {
    xml += '  <url>\n';
    xml += `    <loc>${baseUrl}${page.url}</loc>\n`;
    xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
    xml += `    <priority>${page.priority}</priority>\n`;
    xml += '  </url>\n';
  });

  // Add jewelry items
  jewelryItems.forEach((item) => {
    xml += '  <url>\n';
    xml += `    <loc>${baseUrl}/jewelry/${item.slug}</loc>\n`;
    if (item.lastmod) {
      const lastmodDate = new Date(item.lastmod).toISOString().split('T')[0];
      xml += `    <lastmod>${lastmodDate}</lastmod>\n`;
    }
    xml += `    <changefreq>${item.changefreq}</changefreq>\n`;
    xml += `    <priority>${item.priority}</priority>\n`;
    xml += '  </url>\n';
  });

  // Add blog posts
  blogPosts.forEach((post) => {
    xml += '  <url>\n';
    xml += `    <loc>${baseUrl}/blog/${post.slug}</loc>\n`;
    if (post.lastmod) {
      const lastmodDate = new Date(post.lastmod).toISOString().split('T')[0];
      xml += `    <lastmod>${lastmodDate}</lastmod>\n`;
    }
    xml += `    <changefreq>${post.changefreq}</changefreq>\n`;
    xml += `    <priority>${post.priority}</priority>\n`;
    xml += '  </url>\n';
  });

  xml += '</urlset>';

  return xml;
}

/**
 * Sitemap request handler
 */
exports.getSitemap = async (req, res) => {
  try {
    const xml = await generateSitemap();
    
    res.header('Content-Type', 'application/xml');
    res.header('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour
    res.send(xml);
  } catch (error) {
    console.error('Error generating sitemap:', error);
    res.status(500).send('Error generating sitemap');
  }
};

/**
 * Get sitemap statistics (for admin/debugging)
 */
exports.getSitemapStats = async (req, res) => {
  try {
    const [jewelryItems, blogPosts] = await Promise.all([
      getJewelryItems(),
      getBlogPosts()
    ]);

    res.json({
      success: true,
      stats: {
        totalJewelryItems: jewelryItems.length,
        totalBlogPosts: blogPosts.length,
        totalUrls: 15 + jewelryItems.length + blogPosts.length, // 15 static pages
        lastGenerated: new Date().toISOString()
      },
      sampleJewelry: jewelryItems.slice(0, 5),
      sampleBlogs: blogPosts.slice(0, 5)
    });
  } catch (error) {
    console.error('Error getting sitemap stats:', error);
    res.status(500).json({
      success: false,
      message: 'Error getting sitemap statistics'
    });
  }
};

module.exports = {
  getSitemap,
  getSitemapStats,
  generateSitemap,
  getJewelryItems,
  getBlogPosts
};
