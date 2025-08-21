require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/database');
// const logger = require('./utils/logger');

// Connect to database
connectDB(3, 3000) // 3 retries, starting delay of 3 seconds
  .then(() => {
    console.log('Database connected successfully');
    
    // Start the server
    const PORT = process.env.PORT || 5001;
    
    const server = app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      // if (logger) logger.info(`Server started on port ${PORT}`);
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (err) => {
      console.error(`Unhandled Promise Rejection: ${err.message}`);
      // if (logger) logger.error(`Error: ${err.message}`);
      server.close(() => process.exit(1));
    });
  })
  .catch((err) => {
    console.error('Database connection failed:', err);
    process.exit(1);
  });

module.exports = app;
