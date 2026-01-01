import {
  IsString,
  IsNotEmpty,
  IsPhoneNumber,
  MinLength,
  MaxLength,
  IsObject,
} from 'class-validator';
import type { DeviceFingerprint } from '../../../types';

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(50)
  username: string;

  @IsPhoneNumber()
  @IsNotEmpty()
  phoneNumber: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  password: string;

  @IsObject()
  @IsNotEmpty()
  deviceFingerprint: DeviceFingerprint;

  @IsString()
  @IsNotEmpty()
  cloudflareToken: string;
}

export class LoginDto {
  @IsPhoneNumber()
  @IsNotEmpty()
  phoneNumber: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  @IsObject()
  @IsNotEmpty()
  deviceFingerprint: DeviceFingerprint;

  @IsString()
  @IsNotEmpty()
  cloudflareToken: string;
}

export class CloudflareVerificationDto {
  @IsString()
  @IsNotEmpty()
  token: string;

  @IsString()
  remoteIp?: string;
}
