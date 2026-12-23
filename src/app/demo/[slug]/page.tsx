import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { demoEmail, isDemoSlug } from '@/lib/auth/demo-access';
import { brandOf } from '@/lib/brand';
import { getRequestBrandId } from '@/lib/brand-request';
import { supabaseAdmin } from '@/lib/automations/admin-client';

import { PinForm } from './pin-form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: { absolute: brandOf(await getRequestBrandId()).name } };
}

export default async function DemoPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!isDemoSlug(slug)) notFound();
  const { data } = await supabaseAdmin()
    .from('profiles')
    .select('full_name')
    .eq('email', demoEmail(slug))
    .maybeSingle();
  if (!data) notFound();
  return <PinForm slug={slug} name={data.full_name ?? ''} />;
}
