# GOMENA Custom Apparel Studio

## Store data on a fresh server

The API initializes its SQLite database on first startup and seeds the public storefront data from `artifacts/api-server/src/routes/auth.ts`:

- 8 catalog products, including both hoodie styles and thread options
- 12 ready-made design categories and 12 starter designs
- Manual payment defaults; add UPI or Razorpay credentials in the admin panel after deployment

The storefront fallback catalog is kept in `artifacts/tshirt-studio/src/data.ts`. Admin changes to catalog and ready-made settings are stored in the API database.

The database contains customer accounts, orders, payment settings, and other private data. It is intentionally not tracked in Git. Keep the server's `AUTH_DATA_DIR` persistent between deployments; do not replace it with a copy from another environment.

## Design-library assets

The editor's optional `backbenchers` image library is separate from the seeded ready-made categories. Add only artwork you have permission to publish to the server's `backbenchers` folder; that asset collection is not included in this repository.

## Payment credentials

Configure payment providers through `/atelier-console`. Never commit the API database, uploaded payment QR, or payment credentials. In production, set `PAYMENT_SECRET_ENCRYPTION_KEY` to a secret of at least 32 characters before saving Razorpay credentials.
