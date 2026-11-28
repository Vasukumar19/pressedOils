import { SetMetadata } from '@nestjs/common'
import type { AdminPermission } from '@pressedoils/shared'

export const ADMIN_PERMISSIONS_KEY = 'admin:permissions'
export const ADMIN_STEP_UP_KEY = 'admin:step_up'
export const ADMIN_PUBLIC_KEY = 'admin:public'

export const RequireAdminPermissions = (...permissions: AdminPermission[]) =>
  SetMetadata(ADMIN_PERMISSIONS_KEY, permissions)

export const RequireAdminStepUp = () => SetMetadata(ADMIN_STEP_UP_KEY, true)

export const PublicAdminRoute = () => SetMetadata(ADMIN_PUBLIC_KEY, true)
