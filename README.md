# ezBookkeeping bank helper

A powerful, self-hosted utility designed to streamline the process of importing and matching bank statements with **ezbookkeeping** (https://github.com/mayswind/ezbookkeeping). This tool provides an intelligent interface for parsing financial data, managing transaction history, and ensuring your personal ledgers remain accurate with minimal manual effort.

[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Ready-blue.svg)](#deployment)
[![Docker Support](https://img.shields.io/badge/Docker-Supported-cyan.svg)](#docker-deployment)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Features

- **Automated Parsing**: Intelligently extracts transaction data from bank statements.
- **Smart Matching**: Sophisticated logic to link imported transactions with existing ledger entries.
- **ezbookkeeping Integration**: Seamlessly communicates with your ezbookkeeping instance via API.
- **Historical Analysis**: Tracks import history to prevent duplicates and maintain consistency.
- **Responsive UI**: A modern, clean interface built with SvelteKit and Tailwind CSS.

## Supported Statements

| Bank | Supported formats | Notes |
| :--- | :--- | :--- |
| Т-Банк (Тинькофф) | CSV, XLSX, OFX | Основной табличный импорт для выгрузок Т-Банка. |
| Яндекс Банк (Yandex Pay) | PDF | Импорт по PDF-выписке из Яндекс Банка. |

---

## Deployment

The recommended way to host this application is using **Docker Compose**.

### 1. Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed.
- An active [ezbookkeeping](https://github.com/mayswind/ezbookkeeping) instance.

### 2. Setup

Clone the repository and prepare your environment:

```bash
git clone https://github.com/yourusername/money.git
cd money
cp .env.example .env
```

### 3. Configuration

Edit the `.env` file to match your setup. The core variables are:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `EBKTOOL_SERVER_BASEURL` | The URL of your ezbookkeeping instance | - |
| `EBKTOOL_LOGIN_NAME` | Your ezbookkeeping username | - |
| `EBKTOOL_PASSWORD` | Your ezbookkeeping password | - |
| `ORIGIN` | The public URL where this helper will be hosted | `http://localhost:3000` |
| `EBKIMPORT_DATA_DIR` | Local path for persistent data storage | `./data` |

### 4. Docker Deployment

Launch the application using Docker Compose:

```bash
docker-compose up -d --build
```

The application will be available at `http://localhost:3000` (or your configured `ORIGIN`).

---

## Advanced Configuration

| Environment Variable | Description |
| :--- | :--- |
| `EBKTOOL_ACCEPT_LANGUAGE` | Language header for API requests (e.g., `en`, `ru`) |
| `EBKIMPORT_DEFAULT_UTC_OFFSET` | Default UTC offset in minutes (e.g., `180` for +3) |
| `EBKIMPORT_HISTORY_DAYS` | Number of days to look back for duplicate detection |
| `TZ` | Container timezone (e.g., `Europe/London`) |

---

## Development

If you wish to run the project locally for development:

1. Install dependencies: `npm install`
2. Start the dev server: `npm run dev`
3. Build for production: `npm run build`

---

## Security

Since this tool handles sensitive financial credentials:
- Always host behind a reverse proxy (like Nginx or Traefik) with **HTTPS**.
- Ensure your `.env` file is never committed to version control.
- Regularly update your Docker images to include security patches.

---

## License

Distributed under the MIT License. See `LICENSE` for more information.
