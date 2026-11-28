import { Global, Module } from '@nestjs/common'
import { ProductsModule } from '../products/products.module'
import { SettingsModule } from '../settings/settings.module'
import { AdminAuthController } from './admin-auth.controller'
import { AdminAuthGuard } from './admin-auth.guard'
import { AdminAuthService } from './admin-auth.service'
import { AdminCatalogController } from './admin-catalog.controller'
import { AdminCatalogService } from './admin-catalog.service'
import { AdminOpsController } from './admin-ops.controller'
import { AdminOpsService } from './admin-ops.service'
import { AdminSessionService } from './admin-session.service'
import { AdminUploadsController } from './admin-uploads.controller'
import { AdminUploadsService } from './admin-uploads.service'
import { AssetsPublicController } from './assets-public.controller'
import { UploadStorageService } from './storage.adapter'

@Global()
@Module({
  imports: [ProductsModule, SettingsModule],
  controllers: [
    AdminAuthController,
    AdminUploadsController,
    AdminCatalogController,
    AdminOpsController,
    AssetsPublicController,
  ],
  providers: [
    AdminSessionService,
    AdminAuthGuard,
    AdminAuthService,
    UploadStorageService,
    AdminUploadsService,
    AdminCatalogService,
    AdminOpsService,
  ],
  exports: [
    AdminSessionService,
    AdminAuthGuard,
    AdminAuthService,
    UploadStorageService,
    AdminUploadsService,
    AdminCatalogService,
    AdminOpsService,
  ],
})
export class AdminModule {}
