# Applied Hyper Core admin API patch

The changes in `hyper-core-admin.patch` are already applied to this checkout. Do not apply the patch again; “already exists” and “patch does not apply” errors mean it is being applied a second time.

The temporary `files/` directory was removed after verifying that all 23 files exactly matched their installed copies. Keeping the backend copies inside the Angular app caused the admin lint task to apply Angular dependency-injection rules to NestJS services.

The active backend source and API guide are in `apps/hyper-core/src/app/modules/admin/`. The active frontend authentication client is `apps/admin/src/app/admin-auth.ts`. The original patch is retained here for reference.

From the repository root, verify the installed code with:

```sh
node --test apps/admin/tests/api-wiring.test.cjs apps/hyper-core/tests/admin*.test.cjs
npx tsc -p apps/hyper-core/tsconfig.app.json --noEmit
npx nx lint admin
npx nx lint hyper-core
```

Start development servers from the repository root in separate terminals:

```sh
npm run hyper-core:dev
```

```sh
npx nx serve admin
```

The admin app uses `http://localhost:3000/api/v1` in development and listens on port 4201. Hyper Core needs its existing development environment/database configuration, with `http://localhost:4201` included in `CORS_ORIGINS`.
