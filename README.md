# ezBookkeeping bank helper

A self-hosted utility for importing bank statements into **ezBookkeeping** and matching them against existing transactions. It helps parse financial data, manage import history, and keep personal ledgers accurate with less manual work.

[Repository](https://github.com/streletskiy/ebk-bank-helper)

---

## Features

- **Automated parsing**: Extracts transaction data from bank statements.
- **Smart matching**: Links imported transactions with existing ledger entries.
- **ezBookkeeping integration**: Talks to your ezBookkeeping instance through its API.
- **Import history**: Tracks previously imported statements to prevent duplicates.
- **Reference data refresh**: Reloads accounts, categories, banks, and version metadata from ezBookkeeping without reloading the page.
- **Responsive UI**: Built with SvelteKit and Tailwind CSS.

## Supported Statements

| Bank | Supported formats | Notes |
| :--- | :--- | :--- |
| T-Bank (Tinkoff) | CSV, XLSX, OFX | Primary tabular import for T-Bank exports. |
| Yandex Bank (Yandex Pay) | PDF | PDF statement import for Yandex Bank exports. |

---

## Deployment

The recommended way to run this application is with **Docker Compose**.

### 1. Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed.
- An active [ezBookkeeping](https://github.com/mayswind/ezbookkeeping) instance.

### 2. Setup

Clone the repository and prepare your environment:

```bash
git clone https://github.com/streletskiy/ebk-bank-helper.git
cd ebk-bank-helper
cp .env.example .env
```

### 3. Configuration

Edit the `.env` file to match your setup. The core variables are:

| Variable | Description | Default |
| :--- | :--- | :--- |
| `EBKTOOL_SERVER_BASEURL` | The URL of your ezBookkeeping instance | - |
| `EBKTOOL_LOGIN_NAME` | Your ezBookkeeping username | - |
| `EBKTOOL_PASSWORD` | Your ezBookkeeping password | - |
| `ORIGIN` | The public URL where this helper will be hosted | `http://localhost:3000` |
| `EBKIMPORT_DATA_DIR` | Local path for persistent data storage | `./data` |

### 4. Docker Deployment

Launch the application with Docker Compose:

```bash
docker-compose up -d --build
```

The application will be available at `http://localhost:3000` or at your configured `ORIGIN`.

---

## Advanced Configuration

| Environment Variable | Description |
| :--- | :--- |
| `EBKTOOL_ACCEPT_LANGUAGE` | Language header for API requests, for example `en` or `ru` |
| `EBKIMPORT_DEFAULT_UTC_OFFSET` | Default UTC offset in minutes, for example `180` for `+3` |
| `EBKIMPORT_HISTORY_DAYS` | Number of days to look back for duplicate detection |
| `TZ` | Container timezone, for example `Europe/London` |

---

## Development

If you want to run the project locally for development:

1. Install dependencies: `npm install`
2. Start the dev server: `npm run dev`
3. Build for production: `npm run build`

---

## Security

This application has no authentication or authorization. Run it only on localhost or inside a private, trusted network, and do not expose it to the public internet.

Because the app handles financial credentials, also make sure:

- Your `.env` file is never committed to version control.
- Docker images are updated regularly to pick up security fixes.

---

## License

Distributed under the MIT License. See `LICENSE` for details.
