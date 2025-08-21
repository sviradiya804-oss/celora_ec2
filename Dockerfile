# Use official Node image
FROM node:18-alpine

# Install cron and bash
RUN apk add --no-cache bash curl nano tzdata && \
    apk add --no-cache dcron

# Set working directory
WORKDIR /usr/src/app

# Copy package.json and package-lock.json
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy source code
COPY . .

# Add crontab file
COPY ./cron/exchange.cron /etc/crontabs/root

# Make the cron log directory
RUN mkdir -p /var/log/cron

# Expose app port
EXPOSE 3000

# Start cron and your app together using bash
CMD crond && node server.js
