import { redirect } from 'next/navigation';
import { appConfig } from '@/infrastructure/config/app.config';

export default function Home() {
  redirect(appConfig.app.homePath);
}
