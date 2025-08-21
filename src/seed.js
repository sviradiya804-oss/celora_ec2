const mongoose = require('mongoose');
const { faker } = require('@faker-js/faker');
const { v4: uuidv4 } = require('uuid');
const rawSchemas = require('./models/schema');
require('dotenv').config();

// Set locale to English (for newer versions of faker)
// Note: In newer versions, locale is already 'en' by default
// If you need to explicitly set it, use: faker.locale = 'en';

// Connect to MongoDB
mongoose.connect(process.env.DATABASE_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
});


// List of schema names to skip during seeding
const schemasToSkip = [
  'user',
  'role',
  'faq',
  'blog',
  'data',
  'flatDiscount',
  'coupon',
  'login',
  'collection',
  'order',
  'login'
];

// Generate fake values based on field definition
async function generateFakeValue(fieldDefinition, fieldName = '') {
  // Handle ID fields - generate UUID v4 for any field ending with 'Id' or named 'id'
  if (fieldName.toLowerCase().endsWith('id') || fieldName.toLowerCase() === 'id') {
    return uuidv4();
  }

  // Handle image fields
  if (fieldName.toLowerCase().includes('image') || fieldName.toLowerCase().includes('url')) {
    return `https://picsum.photos/seed/${faker.string.uuid()}/640/480.jpg`;
  }

  // Handle ObjectId
  if (fieldDefinition === mongoose.Schema.Types.ObjectId) {
    return new mongoose.Types.ObjectId();
  }

  const fieldType = fieldDefinition?.type || fieldDefinition;

  // Handle enum
  if (fieldType === String && Array.isArray(fieldDefinition?.enum)) {
    return faker.helpers.arrayElement(fieldDefinition.enum);
  }

  // Generate contextual English content based on field name
  if (fieldType === String) {
    const lowerFieldName = fieldName.toLowerCase();

    // Generate appropriate English content based on field name
    if (lowerFieldName.includes('name') || lowerFieldName.includes('title')) {
      return faker.commerce.productName();
    } else if (lowerFieldName.includes('description')) {
      return faker.commerce.productDescription();
    } else if (lowerFieldName.includes('email')) {
      return faker.internet.email();
    } else if (lowerFieldName.includes('phone')) {
      return faker.phone.number();
    } else if (lowerFieldName.includes('address')) {
      return faker.location.streetAddress();
    } else if (lowerFieldName.includes('city')) {
      return faker.location.city();
    } else if (lowerFieldName.includes('country')) {
      return faker.location.country();
    } else if (lowerFieldName.includes('company')) {
      return faker.company.name();
    } else if (lowerFieldName.includes('color')) {
      return faker.color.human();
    } else if (lowerFieldName.includes('category')) {
      return faker.commerce.department();
    } else if (lowerFieldName.includes('brand')) {
      return faker.company.name();
    } else if (lowerFieldName.includes('tag')) {
      return faker.commerce.productAdjective();
    } else {
      // Default to meaningful English words
      return faker.commerce.productAdjective() + ' ' + faker.commerce.productMaterial();
    }
  }

  switch (fieldType) {
    case Number:
      return faker.number.int({ min: 1, max: 1000 });
    case Boolean:
      return faker.datatype.boolean();
    case Date:
      return faker.date.recent();
    default:
      return faker.lorem.word();
  }
}

// Handle nested array of objects (e.g., faq.qa)
async function generateNestedArrayObject(def, count = 2) {
  const arr = [];
  for (let i = 0; i < count; i++) {
    const obj = {};
    for (const [key, val] of Object.entries(def)) {
      if (Array.isArray(val)) {
        // Generate meaningful English sentences
        obj[key] = Array.from({ length: 2 }, () => faker.lorem.sentence());
      } else {
        obj[key] = await generateFakeValue(val, key);
      }
    }
    arr.push(obj);
  }
  return arr;
}

// Handle embedded arrays (e.g., links: [{ name, url }])
async function generateEmbeddedArray(fieldDef, count = 2) {
  const arr = [];
  for (let i = 0; i < count; i++) {
    const obj = {};
    for (const [key, val] of Object.entries(fieldDef)) {
      obj[key] = await generateFakeValue(val, key);
    }
    arr.push(obj);
  }
  return arr;
}

// Seeding function
async function seed() {
  try {
    await mongoose.connection.dropDatabase();

    for (const [modelName, schemaDef] of Object.entries(rawSchemas)) {
      if (schemasToSkip.includes(modelName)) {
        console.log(`⏭️ Skipping seeding for: ${modelName}`);
        continue;
      }

      const schema = new mongoose.Schema(schemaDef);
      const Model = mongoose.model(modelName, schema);

      const sampleDocs = [];

      for (let i = 0; i < 10; i++) {
        const doc = {};

        for (const [key, val] of Object.entries(schemaDef)) {
          if (modelName === 'faq' && key === 'qa') {
            doc[key] = await generateNestedArrayObject(val[0]);
          } else if (Array.isArray(val)) {
            const itemType = val[0];

            if (typeof itemType === 'object' && !('type' in itemType)) {
              // Embedded array like: links: [{ name: String }]
              doc[key] = await generateEmbeddedArray(itemType);
            } else {
              // Primitive array like: tags: [String]
              const arrayValues = [];
              for (let j = 0; j < 2; j++) {
                arrayValues.push(await generateFakeValue(itemType, key));
              }
              doc[key] = arrayValues;
            }
          } else if (val && typeof val === 'object') {
            // Complex field with options (like { type: String, enum: [...] })
            doc[key] = await generateFakeValue(val, key);
          } else {
            // Simple primitive field
            doc[key] = await generateFakeValue(val, key);
          }
        }

        sampleDocs.push(doc);
      }

      await Model.insertMany(sampleDocs);
      console.log(` Inserted data for: ${modelName}`);
    }

    console.log('🎉 All data seeded successfully.');
    process.exit();
  } catch (err) {
    console.error('❌ Error:', err);
    process.exit(1);
  }
}

seed();
