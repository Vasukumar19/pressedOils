import { Module } from '@nestjs/common'
import { AdminModule } from '../admin/admin.module'
import { ProductsModule } from '../products/products.module'
import { QueueModule } from '../queue/queue.module'
import { RedisModule } from '../redis/redis.module'
import { AdminTrustController } from './admin-trust.controller'
import { TrustController } from './trust.controller'
import { TrustService } from './trust.service'

@Module({
  imports: [ProductsModule, AdminModule, QueueModule, RedisModule],
  controllers: [TrustController, AdminTrustController],
  providers: [TrustService],
  exports: [TrustService],
})
export class TrustModule {}
