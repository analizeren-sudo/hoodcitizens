# Hood Citizens — Manual Test Checklist

Run through this after applying the migration and configuring env vars.
Toggle flags from the admin **Site Controls** card as noted.

## Public form (`#register`)

- [ ] With **Applications Open = off**, the submit button is disabled and the
      "GTD WL applications are currently closed." message shows.
- [ ] Server still rejects a forged submit while closed (`applications_closed`).
- [ ] With **Applications Open = on**, a valid application submits and shows the
      pending success state.
- [ ] Invalid wallet (`0x` + not 40 hex) is rejected.
- [ ] Invalid username (symbols / >15 chars) is rejected.
- [ ] Duplicate wallet is rejected with "already exists for this wallet".
- [ ] Duplicate X username is rejected with "already exists for this X account".
- [ ] Re-using the same tweet or comment link is rejected (`duplicate_social_link`).
- [ ] A public (anon) user cannot read the applications list (see Security).

## Auth

- [ ] Wrong password on `/admin/login` shows a safe error, no session created.
- [ ] A signed-in **non-admin** account is signed out with the "not authorized"
      message and cannot reach `/admin`.
- [ ] After logout, visiting `/admin` redirects to `/admin/login`.
- [ ] Direct refresh of `/admin` and `/admin/login` works (no 404, re-checks auth).

## Admin dashboard

- [ ] Pending list loads; stat cards show correct totals.
- [ ] Approve moves an application to approved; `reviewed_at` / `reviewed_by` set.
- [ ] Reject moves an application to rejected; admin note saved.
- [ ] Reset to Pending clears `reviewed_at` / `reviewed_by`.
- [ ] Filter (All/Pending/Approved/Rejected) and search (username/wallet) work.
- [ ] Pagination pulls pages via range queries (not the whole table at once).
- [ ] "Export approved wallets" CSV contains only approved, lowercase, de-duped.
- [ ] Export works across more than 1000 approved rows (paged export).

## Wallet checker (`#wallet-checker`)

- [ ] With **Wallet Checker Live = off**, no status is revealed; the "results are
      not live yet" message shows.
- [ ] With it on, pending / approved / rejected wallets show the right result.
- [ ] An unknown wallet shows "no application found".
- [ ] The checker never returns username, tweet, comment, note, or any list.

## Security

- [ ] anon cannot `select` from `applications` directly (via SQL/REST).
- [ ] anon cannot `insert` into `applications` directly.
- [ ] anon cannot `update` application status directly.
- [ ] authenticated non-admin cannot `select` applications.
- [ ] authenticated non-admin calling `review_gtd_application` gets `unauthorized`.
- [ ] `service_role` / secret key is NOT present anywhere in the client bundle
      (search the built `.next` output — only the publishable/anon key appears).

### Quick SQL probes (run as anon via the REST API or an anon-key client)

```sql
-- should all fail or return zero rows for a non-admin / anon caller:
select * from public.applications;                 -- blocked by RLS/grants
insert into public.applications (x_username) values ('x'); -- no grant
update public.applications set status = 'approved';        -- no grant
```
