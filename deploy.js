#!/usr/bin/env node

/**
 * Local Deployment Script for Celora Backend
 * Deploys to Azure Web App (celoraApi)
 */

const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

// Configuration
const CONFIG = {
    appName: 'celoraApi',
    resourceGroup: 'celora-backend',
    zipFileName: 'release.zip',
    excludePatterns: [
        'node_modules/*',
        '.git/*',
        '.github/*',
        '.env',
        '.DS_Store',
        'test_gemstone_import.csv',
        'release.zip',
        'deploy.js'
    ]
};

// Utility functions
function log(message) {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${message}`);
}

function logError(message) {
    const timestamp = new Date().toISOString();
    console.error(`[${timestamp}] ERROR: ${message}`);
}

function logSuccess(message) {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] SUCCESS: ${message}`);
}

function logStep(step, message) {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] [Step ${step}] ${message}`);
}

// Check if Azure CLI is installed and logged in
function checkAzureCli() {
    logStep(1, 'Checking Azure CLI installation...');

    try {
        const version = execSync('az --version', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
        const versionMatch = version.match(/azure-cli\s+(\d+\.\d+\.\d+)/);
        if (versionMatch) {
            log(`Azure CLI version: ${versionMatch[1]}`);
        }
    } catch (error) {
        logError('Azure CLI is not installed. Please install it from https://docs.microsoft.com/en-us/cli/azure/install-azure-cli');
        process.exit(1);
    }

    logStep(1, 'Checking Azure login status...');

    try {
        const account = execSync('az account show --query name -o tsv', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
        log(`Logged in to Azure account: ${account.trim()}`);
    } catch (error) {
        logError('Not logged in to Azure. Please run "az login" first.');
        process.exit(1);
    }
}

// Clean up old zip file
function cleanupOldZip() {
    logStep(2, 'Cleaning up old deployment package...');

    const zipPath = path.join(process.cwd(), CONFIG.zipFileName);
    if (fs.existsSync(zipPath)) {
        fs.unlinkSync(zipPath);
        log(`Removed old ${CONFIG.zipFileName}`);
    } else {
        log('No old deployment package found');
    }
}

// Create deployment zip
function createDeploymentZip() {
    logStep(3, 'Creating deployment package...');

    const excludeArgs = CONFIG.excludePatterns.map(pattern => `-x "${pattern}"`).join(' ');
    const zipCommand = `zip -r ${CONFIG.zipFileName} . ${excludeArgs}`;

    log(`Running: ${zipCommand}`);

    try {
        execSync(zipCommand, {
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
            cwd: process.cwd()
        });

        const stats = fs.statSync(path.join(process.cwd(), CONFIG.zipFileName));
        const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
        log(`Created ${CONFIG.zipFileName} (${sizeMB} MB)`);
    } catch (error) {
        logError(`Failed to create deployment package: ${error.message}`);
        process.exit(1);
    }
}

// Deploy to Azure
function deployToAzure() {
    logStep(4, 'Deploying to Azure Web App...');

    const deployCommand = [
        'az', 'webapp', 'deploy',
        '--name', CONFIG.appName,
        '--resource-group', CONFIG.resourceGroup,
        '--src-path', CONFIG.zipFileName,
        '--type', 'zip',
        '--async', 'true'
    ];

    log(`Running: ${deployCommand.join(' ')}`);
    log(`Target: ${CONFIG.appName} in ${CONFIG.resourceGroup}`);
    log('');
    log('--- Azure Deployment Output ---');

    try {
        const result = execSync(deployCommand.join(' '), {
            encoding: 'utf8',
            stdio: 'inherit',
            cwd: process.cwd()
        });

        log('--- End Azure Output ---');
        log('');
        logSuccess(`Deployment initiated to ${CONFIG.appName}`);
    } catch (error) {
        log('--- End Azure Output ---');
        logError(`Deployment failed: ${error.message}`);
        process.exit(1);
    }
}

// Show deployment status
function showDeploymentInfo() {
    logStep(5, 'Deployment Information');

    log(`App Name: ${CONFIG.appName}`);
    log(`Resource Group: ${CONFIG.resourceGroup}`);
    log(`App URL: https://${CONFIG.appName}.azurewebsites.net`);
    log('');
    log('To view deployment logs, run:');
    log(`  az webapp log tail --name ${CONFIG.appName} --resource-group ${CONFIG.resourceGroup}`);
    log('');
    log('To check deployment status:');
    log(`  az webapp show --name ${CONFIG.appName} --resource-group ${CONFIG.resourceGroup} --query state -o tsv`);
}

// Main execution
function main() {
    console.log('');
    console.log('========================================');
    console.log('  Celora Backend - Local Deployment');
    console.log('========================================');
    console.log('');

    const startTime = Date.now();

    try {
        checkAzureCli();
        cleanupOldZip();
        createDeploymentZip();
        deployToAzure();
        showDeploymentInfo();

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        console.log('');
        console.log('========================================');
        logSuccess(`Deployment completed in ${duration}s`);
        console.log('========================================');
        console.log('');

    } catch (error) {
        logError(`Deployment failed: ${error.message}`);
        process.exit(1);
    }
}

// Run the script
main();
