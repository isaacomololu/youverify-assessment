FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3004

CMD ["node", "src/server.js"]
