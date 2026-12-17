# Deploy the catalog to Vercel

1. Import the GitHub repository with the repository root as the project directory. The routing and build configuration is in vercel.json.
2. Under Storage, create a public Vercel Blob store and connect it to the project's Production environment. Check that BLOB_READ_WRITE_TOKEN is available to the deployment. For Preview writes, use a separate store and separate credentials.
3. In the Production environment, set USK_ADMIN_USERNAME, USK_ADMIN_PASSWORD (a new strong password), and USK_SESSION_SECRET (an independent random secret). Generate the session secret locally with `python -c "import secrets; print(secrets.token_urlsafe(48))"`.
4. Deploy or redeploy after setting the variables. Verify public search and filtered PDF export. Sign in, create a test book with a cover, reload its detail, then edit and delete the test entry.

The bundled catalog and existing covers are the initial collection. Each online save writes a versioned CSV containing additions, edits and deletion markers under catalog/v1/ in Blob. The lowest numbered filename is the newest. Older versions and past cover uploads consume storage until removed. Keep the current CSV and referenced covers when cleaning up. All data in this public store should be suitable for public access. New uploaded covers use the sampul/ prefix. The online upload limit is 3 MiB per cover.

Check current plan eligibility and limits before enabling an institutional deployment:
https://vercel.com/docs/plans/hobby
https://vercel.com/docs/vercel-blob/usage-and-pricing
