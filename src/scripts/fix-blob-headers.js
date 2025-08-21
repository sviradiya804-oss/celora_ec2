const { BlobServiceClient } = require('@azure/storage-blob');
const path = require('path');
require('dotenv').config();

const AZURE_STORAGE_CONNECTION_STRING = process.env.AZURE_STORAGE_CONNECTION_STRING;

if (!AZURE_STORAGE_CONNECTION_STRING) {
  throw new Error("Azure Storage connection string not found in environment variables.");
}

const blobServiceClient = BlobServiceClient.fromConnectionString(AZURE_STORAGE_CONNECTION_STRING);

// Utility: detect MIME type from extension
function getMimeType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.bmp': return 'image/bmp';
    case '.svg': return 'image/svg+xml';
    case '.mp4': return 'video/mp4';
    case '.mov': return 'video/quicktime';
    case '.avi': return 'video/x-msvideo';
    case '.mkv': return 'video/x-matroska';
    case '.webm': return 'video/webm';
    case '.mp3': return 'audio/mpeg';
    case '.wav': return 'audio/wav';
    case '.ogg': return 'audio/ogg';
    case '.pdf': return 'application/pdf';
    default: return 'application/octet-stream';
  }
}

async function fixHeaders(containerName) {
  const containerClient = blobServiceClient.getContainerClient(containerName);

  for await (const blob of containerClient.listBlobsFlat()) {
    const blobClient = containerClient.getBlockBlobClient(blob.name);

    const contentType = getMimeType(blob.name);

    console.log(`Updating headers for: ${blob.name} -> ${contentType}`);

    await blobClient.setHTTPHeaders({
      blobContentType: contentType,
      blobContentDisposition: 'inline'
    });
  }

  console.log("✅ All blobs updated!");
}

// Run for your container (example: 'images')
fixHeaders('images').catch(console.error);
