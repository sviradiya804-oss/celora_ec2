const mongoose = require('mongoose');
require('dotenv').config();

// Import models
const User = require('./src/models/User');
const Role = require('./src/models/Role');

async function createTestAdmin() {
  try {
    // Connect to MongoDB
    const dbUri = process.env.MONGODB_URI || process.env.DATABASE_URI;
    await mongoose.connect(dbUri, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log('✅ Connected to MongoDB');

    // Check if user already exists
    const existingUser = await User.findOne({ email: 'testadmin@celora.com' });
    if (existingUser) {
      console.log('⚠️  User testadmin@celora.com already exists');
      console.log('User ID:', existingUser._id);
      console.log('Role:', existingUser.role);
      
      // Delete the existing user to recreate
      await User.findByIdAndDelete(existingUser._id);
      console.log('🗑️  Deleted existing user');
    }

    // Find or create ADMIN role
    let adminRole = await Role.findOne({ name: 'ADMIN' });
    
    if (!adminRole) {
      console.log('📝 ADMIN role not found, checking for available roles...');
      const allRoles = await Role.find({});
      console.log('\n Available roles in database:');
      allRoles.forEach(role => {
        console.log(`   - ${role.name} (ID: ${role._id})`);
      });
      
      // Use SUPERADMIN if exists, or first available admin-like role
      adminRole = await Role.findOne({ 
        $or: [
          { name: 'SUPERADMIN' },
          { name: /admin/i },
          { name: 'GHB Admin' }
        ]
      });
      
      if (!adminRole) {
        console.log('\n❌ No admin role found. Creating ADMIN role...');
        adminRole = await Role.create({
          name: 'ADMIN',
          description: 'Administrator with full access',
          permissions: []
        });
        console.log('✅ Created ADMIN role:', adminRole._id);
      } else {
        console.log(`\n✅ Using role: ${adminRole.name}`);
      }
    }

    // Create test admin user
    const testAdmin = new User({
      name: 'Test Admin',
      firstName: 'Test',
      lastName: 'Admin',
      email: 'testadmin@celora.com',
      password: 'admin123', // Will be hashed by pre-save middleware
      phone: '1234567890',
      role: adminRole._id,
      isEmailVerified: true,
      status: 'active'
    });

    await testAdmin.save();
    console.log('\n✅ Test admin user created successfully!');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📧 Email:', testAdmin.email);
    console.log('🔑 Password: admin123');
    console.log('🆔 User ID:', testAdmin._id);
    console.log('👤 Role:', adminRole.name);
    console.log('🔐 Password Hash:', testAdmin.password.substring(0, 30) + '...');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    // Verify the password is hashed
    const isHashed = testAdmin.password.startsWith('$2');
    console.log('\n✅ Password is hashed:', isHashed ? 'YES ✓' : 'NO ✗');
    
    // Store user ID for later use
    const fs = require('fs');
    fs.writeFileSync('test-admin-credentials.txt', JSON.stringify({
      userId: testAdmin._id.toString(),
      email: testAdmin.email,
      password: 'admin123',
      role: adminRole.name
    }, null, 2));
    console.log('📝 Credentials saved to test-admin-credentials.txt');

  } catch (error) {
    console.error('❌ Error:', error.message);
    console.error(error);
  } finally {
    await mongoose.connection.close();
    console.log('\n👋 Disconnected from MongoDB');
  }
}

createTestAdmin();
