import { Global, Module } from '@nestjs/common';
import { SMS_GATEWAY } from '#core/application/ports/sms.port.js';
import { HttpSmsGateway } from './http-sms.gateway.js';

/** Outbound SMS for every feature: inject SMS_GATEWAY (borrower messages, staff sign-in codes). */
@Global()
@Module({
  providers: [{ provide: SMS_GATEWAY, useClass: HttpSmsGateway }],
  exports: [SMS_GATEWAY],
})
export class SmsModule {}
