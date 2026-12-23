'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle, ArrowRight, Ban, Check, Clock, Database, FileCheck2, MapPin, MessageCircle, Package,
  Phone, Play, Send, ShoppingBasket, Store, UserRound, Wallet,
} from 'lucide-react';
import CallsPage from '@/app/(dashboard)/calls/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { createDemo, totals, type Demo, type DemoRow, type DemoState, type ShopStatus } from '@/lib/demo/engine';
import type { DemoViewId } from '@/lib/demo/worlds';
import { money, quantity } from '@/lib/erp/desk';
import { cn } from '@/lib/utils';

// The app's screens over a sample company. Copy is in Spanish only, like
// the sample calls: it is a sales demo, and the companies are Chilean.
// Titles only; what each thing does shows on hover (`title`).

const STATUS: Record<ShopStatus, { label: string; tone: string }> = {
  pendiente: { label: 'Sin visita', tone: 'bg-muted text-muted-foreground' },
  contactado: { label: 'Conversando', tone: 'bg-primary/10 text-primary' },
  por_validar: { label: 'Por validar', tone: 'bg-status-warning/15 text-status-warning' },
  en_erp: { label: 'En Random', tone: 'bg-status-good/15 text-status-good' },
  no_compra: { label: 'No compró', tone: 'bg-muted text-muted-foreground' },
  persona: { label: 'Con una persona', tone: 'bg-status-serious/15 text-status-serious' },
};
const ORDER = Object.keys(STATUS) as ShopStatus[];

interface Ctx {
  demo: Demo;
  state: DemoState;
  open: (id: string) => void;
}

export function DemoScreens({ view, company }: { view: DemoViewId; company?: string }) {
  const [demo] = useState(() => createDemo(view, undefined, company));
  const state = useSyncExternalStore(demo.subscribe, demo.get, demo.get);
  const pathname = usePathname();
  const router = useRouter();
  const [picked, setPicked] = useState(demo.get().rows[0].id);
  const ctx: Ctx = {
    demo,
    state,
    open: (id) => {
      setPicked(id);
      router.push('/inbox');
    },
  };
  const at = (path: string) => pathname.startsWith(path);

  if (at('/calls')) return <CallsPage />;
  if (at('/inbox')) return <Inbox {...ctx} picked={picked} pick={setPicked} />;
  if (at('/contacts') || at('/customers')) return <Shops {...ctx} />;
  if (at('/pipelines')) return <Pipeline {...ctx} />;
  if (at('/broadcasts')) return <Segments {...ctx} />;
  if (at('/automations') || at('/flows')) return <Rules />;
  if (at('/agents') || at('/settings')) return <Connection {...ctx} />;
  if (at('/notifications')) return <Alerts {...ctx} />;
  return <Overview {...ctx} />;
}

// ------------------------------------------------------------ pieces

function Title({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">{children}</h2>
      {action}
    </div>
  );
}

function StatusChip({ status }: { status: ShopStatus }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', STATUS[status].tone)}>{STATUS[status].label}</span>;
}

function CoverButton({ demo, state }: Ctx) {
  const left = state.rows.filter((r) => r.permission && !r.messages.length).length;
  return (
    <Button
      onClick={() => void demo.cover()}
      disabled={state.covering || !left}
      title="El asistente escribe a cada almacén que dio permiso y que nadie alcanzó a visitar"
    >
      <Play className="size-4" />
      {state.covering ? 'Atendiendo…' : left ? `Atender ${left} almacenes` : 'Cartera atendida'}
    </Button>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;

// ------------------------------------------------------------ screens

function Overview(ctx: Ctx) {
  const { demo, state, open } = ctx;
  const t = totals(state);
  const tiles = [
    { label: 'Sin visita', value: state.rows.length, icon: Store, hint: 'Almacenes que ningún vendedor alcanzó a visitar' },
    { label: 'Atendidos', value: t.contacted, icon: MessageCircle, hint: 'Ya recibieron su mensaje por WhatsApp' },
    { label: 'Pedidos', value: t.orders, icon: ShoppingBasket, hint: 'Confirmados por el almacén' },
    { label: 'Venta neta', value: money(t.net), icon: Wallet, hint: 'Suma de los pedidos confirmados, con precios del ERP' },
  ];
  const review = state.rows.filter((r) => r.status === 'por_validar');
  const reasons = state.rows.filter((r) => r.status === 'no_compra');
  return (
    <div>
      <Title action={<CoverButton {...ctx} />}>{demo.world.company}</Title>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(({ label, value, icon: Icon, hint }) => (
          <Card key={label} title={hint} className="gap-2 px-4">
            <span className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="size-4" />{label}</span>
            <span className="text-2xl font-bold tabular-nums">{value}</span>
          </Card>
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card className="gap-0 py-0">
          <ul className="divide-y divide-border">
            {state.rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => open(r.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.name}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="size-3" />{r.town} · {r.unvisited} días</span>
                  </span>
                  {r.order && (r.status === 'por_validar' || r.status === 'en_erp') && <span className="text-sm font-medium tabular-nums">{money(r.order.netTotal)}</span>}
                  {r.typing ? <Dots /> : <StatusChip status={r.status} />}
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card className="gap-0 py-0">
            <h3 className="flex items-center gap-2 border-b border-border px-4 py-3 font-semibold" title="Nada entra al ERP sin este visto bueno, salvo que actives la grabación directa">
              <FileCheck2 className="size-4 text-status-warning" />Por validar
            </h3>
            {review.length ? (
              <ul className="divide-y divide-border">
                {review.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 px-4 py-2.5">
                    <button type="button" onClick={() => open(r.id)} className="min-w-0 flex-1 text-left hover:underline">
                      <span className="block truncate text-sm font-medium">{r.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{r.order && money(r.order.netTotal)}</span>
                    </button>
                    <Button size="sm" onClick={() => void demo.validate(r.id)}><Check className="size-4" />Validar</Button>
                  </li>
                ))}
              </ul>
            ) : <Empty>Nada pendiente</Empty>}
          </Card>
          <Card className="gap-0 py-0">
            <h3 className="flex items-center gap-2 border-b border-border px-4 py-3 font-semibold" title="Lo que respondió cada almacén que no compró"><Ban className="size-4" />Por qué no compran</h3>
            {reasons.length ? (
              <ul className="divide-y divide-border text-sm">
                {reasons.map((r) => (
                  <li key={r.id} className="flex justify-between gap-3 px-4 py-2.5"><span className="truncate">{r.name}</span><span className="text-muted-foreground">{r.reason}</span></li>
                ))}
              </ul>
            ) : <Empty>Aún sin respuestas</Empty>}
          </Card>
        </div>
      </div>
    </div>
  );
}

const Dots = () => (
  <span className="flex gap-1" aria-label="Escribiendo">
    {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-primary motion-reduce:animate-none" style={{ animationDelay: `${i * 120}ms` }} />)}
  </span>
);

function Inbox({ demo, state, picked, pick }: Ctx & { picked: string; pick: (id: string) => void }) {
  const r = state.rows.find((x) => x.id === picked)!;
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [r.messages.length, r.typing, picked]);
  const send = (value: string) => {
    setText('');
    void demo.say(r.id, value);
  };
  const quoted = r.order?.status === 'quoted';
  const first = demo.world.products.find((p) => p.code === r.usual[0][0])!;
  const done = r.status === 'por_validar' || r.status === 'en_erp';
  const quick = done
    ? ['Agrega 2 más', 'Llegó en mal estado']
    : quoted
    ? ['Sí, confirmo', `Agrega 2 de ${first.name.toLowerCase()}`, 'No gracias']
    : ['Lo de siempre', `¿Cuánto vale ${first.name.toLowerCase()}?`, 'Está muy caro', 'Prefiero al vendedor'];
  return (
    <div className="grid gap-4 lg:h-full lg:min-h-[32rem] lg:grid-cols-[11.5rem_minmax(0,1fr)_14rem] xl:grid-cols-[15rem_minmax(0,1fr)_17rem]">
      <Card className="max-h-52 gap-0 overflow-y-auto py-0 lg:max-h-none">
        <ul>
          {state.rows.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => pick(x.id)} aria-current={x.id === picked} className={cn('flex w-full flex-col items-start gap-1 border-b border-border px-3 py-2.5 text-left transition-colors hover:bg-muted/60', x.id === picked && 'bg-primary/10')}>
                <span className="w-full truncate text-sm font-medium">{x.name}</span>
                {x.typing ? <Dots /> : <StatusChip status={x.status} />}
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="min-h-96 gap-0 py-0">
        <header className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Store className="size-4 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
          <span className="hidden xl:block"><StatusChip status={r.status} /></span>
        </header>
        <div className="flex-1 space-y-2 overflow-y-auto bg-muted/30 p-4" aria-live="polite">
          {r.messages.map((m, i) => (
            <p key={i} className={cn('w-fit max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-line', m.from === 'agente' ? 'ml-auto rounded-br-sm bg-primary text-primary-foreground' : 'rounded-bl-sm bg-card ring-1 ring-border')}>{m.text}</p>
          ))}
          {r.typing && <div className="ml-auto w-fit rounded-2xl bg-card px-3 py-3 ring-1 ring-border"><Dots /></div>}
          {!r.messages.length && (
            <div className="flex h-full min-h-48 items-center justify-center">
              {r.permission ? (
                <Button onClick={() => void demo.open(r.id)}><Send className="size-4" />Escribirle</Button>
              ) : (
                <span className="flex items-center gap-2 text-sm text-muted-foreground"><Ban className="size-4" />Sin permiso de contacto</span>
              )}
            </div>
          )}
          <div ref={end} />
        </div>
        {r.messages.length > 0 && r.permission && (
          <footer className="space-y-2 border-t border-border p-3">
            <div className="flex flex-wrap gap-2">
              {quick.map((q) => (
                <Button key={q} size="sm" variant="outline" disabled={r.typing || state.covering} onClick={() => send(q)}>{q}</Button>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(text); }}>
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Responde como ${r.owner}`} aria-label={`Responde como ${r.owner}`} disabled={state.covering} />
              <Button type="submit" size="icon" aria-label="Enviar" disabled={r.typing || state.covering || !text.trim()}><Send className="size-4" /></Button>
            </form>
          </footer>
        )}
      </Card>

      <Card className="gap-0 py-0">
        <h3 className="flex items-center gap-2 border-b border-border px-4 py-3 font-semibold" title="Lo que el asistente lee del ERP para este cliente"><Database className="size-4 text-primary" />{demo.world.erpName}</h3>
        <dl className="space-y-2 border-b border-border px-4 py-3 text-sm">
          <Fact label="Contacto" value={r.owner} />
          <Fact label="Lista" value={demo.world.priceList} />
          <Fact label="Compra al mes" value={money(r.monthly)} />
          <Fact label="Sin visita" value={`${r.unvisited} días`} />
        </dl>
        {r.order ? (
          <div className="space-y-3 px-4 py-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{r.order.reference}</span>
              {r.order.status === 'quoted' ? <Badge variant="outline">Cotizado</Badge> : <StatusChip status={r.status} />}
            </div>
            <ul className="space-y-1.5">
              {r.order.lines.map((l) => (
                <li key={l.code} className="flex justify-between gap-2"><span className="min-w-0 truncate">{quantity(l.quantity)} {l.unit === 'unidad' ? '×' : l.unit} {l.name}</span><span className="tabular-nums">{money(l.quantity * l.netPrice)}</span></li>
              ))}
            </ul>
            <div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Neto</span><span className="tabular-nums">{money(r.order.netTotal)}</span></div>
            {r.status === 'por_validar' && <Button className="w-full" onClick={() => void demo.validate(r.id)}><Check className="size-4" />Validar pedido</Button>}
            {r.order.number && <p className="flex items-center gap-2 font-medium text-status-good"><Check className="size-4" />N.º {r.order.number}</p>}
          </div>
        ) : (
          <ul className="space-y-1.5 px-4 py-3 text-sm" title="Precio y stock según el ERP">
            {state.products.map((p) => (
              <li key={p.code} className="flex justify-between gap-2"><span className="min-w-0 truncate">{p.name}</span><span className="text-muted-foreground tabular-nums">{quantity(p.stock ?? 0)} {p.unit}</span></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="truncate font-medium">{value}</dd></div>
);

function Shops(ctx: Ctx) {
  const { state, open } = ctx;
  return (
    <div>
      <Title action={<CoverButton {...ctx} />}>Almacenes</Title>
      <Card className="overflow-x-auto py-0">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="border-b border-border text-left text-muted-foreground">
            <tr>{['Almacén', 'Comuna', 'Sin visita', 'Compra al mes', 'Permiso', 'Estado'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {state.rows.map((r) => (
              <tr key={r.id} className="hover:bg-muted/60">
                <td className="px-4 py-2.5"><button type="button" className="font-medium hover:underline" onClick={() => open(r.id)}>{r.name}</button></td>
                <td className="px-4 py-2.5 text-muted-foreground">{r.town}</td>
                <td className="px-4 py-2.5 tabular-nums">{r.unvisited} días</td>
                <td className="px-4 py-2.5 tabular-nums">{money(r.monthly)}</td>
                <td className="px-4 py-2.5">{r.permission ? <Check className="size-4 text-status-good" aria-label="Sí" /> : <Ban className="size-4 text-muted-foreground" aria-label="No" />}</td>
                <td className="px-4 py-2.5"><StatusChip status={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Pipeline(ctx: Ctx) {
  const { state, open } = ctx;
  const sum = (rows: DemoRow[]) => rows.reduce((s, r) => s + (r.order?.netTotal ?? 0), 0);
  return (
    <div>
      <Title action={<CoverButton {...ctx} />}>Gestión de la semana</Title>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {ORDER.map((s) => {
          const rows = state.rows.filter((r) => r.status === s);
          return (
            <section key={s} className="w-52 shrink-0 rounded-xl bg-muted/40 p-2">
              <h3 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">{STATUS[s].label}<span className="text-muted-foreground tabular-nums">{rows.length}</span></h3>
              {(s === 'por_validar' || s === 'en_erp') && rows.length > 0 && <p className="px-1 pb-2 text-xs text-muted-foreground tabular-nums">{money(sum(rows))}</p>}
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => open(r.id)} className="w-full rounded-lg bg-card p-3 text-left text-sm ring-1 ring-border transition-colors hover:ring-primary">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{r.reason ?? r.town}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Segments(ctx: Ctx) {
  const { state } = ctx;
  const ok = state.rows.filter((r) => r.permission);
  const top = state.products[0];
  const list = [
    { icon: Clock, name: 'Sin visita hace 15 días o más', rows: ok.filter((r) => r.unvisited >= 15) },
    { icon: Wallet, name: 'Compran sobre $400.000 al mes', rows: ok.filter((r) => r.monthly > 400_000) },
    { icon: Package, name: `Aún no llevan ${top.name}`, rows: ok.filter((r) => !r.usual.some(([c]) => c === top.code)) },
    { icon: Ban, name: 'No compraron esta semana', rows: ok.filter((r) => r.status === 'no_compra') },
  ];
  return (
    <div>
      <Title action={<CoverButton {...ctx} />}>A quién escribirle</Title>
      <div className="grid gap-3 md:grid-cols-2">
        {list.map(({ icon: Icon, name, rows }) => (
          <Card key={name} className="flex-row items-center gap-3 px-4" title={rows.map((r) => r.name).join(', ') || 'Nadie por ahora'}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="size-5" /></span>
            <span className="min-w-0 flex-1 font-medium">{name}</span>
            <span className="text-2xl font-bold tabular-nums">{rows.length}</span>
          </Card>
        ))}
      </div>
    </div>
  );
}

const RULES = [
  { icon: UserRound, when: 'Vendedor ausente', then: 'Atender su cartera', hint: 'El asistente escribe a los almacenes de esa ruta que dieron permiso' },
  { icon: Clock, when: '15 días sin visita', then: 'Ofrecer lo de siempre', hint: 'Usa la última compra registrada en el ERP' },
  { icon: Ban, when: 'No compró', then: 'Anotar el motivo', hint: 'Precio, stock, otro proveedor o el que diga' },
  { icon: AlertTriangle, when: 'Reclamo o duda', then: 'Avisar a una persona', hint: 'El asistente no improvisa: deja el chat a cargo del equipo' },
  { icon: Phone, when: 'No responde por WhatsApp', then: 'Llamar', hint: 'Opcional' },
];

function Rules() {
  return (
    <div>
      <Title>Qué hace solo</Title>
      <div className="grid gap-3 md:grid-cols-2">
        {RULES.map(({ icon: Icon, when, then, hint }) => (
          <Card key={when} title={hint} className="flex-row items-center gap-3 px-4">
            <Icon className="size-5 shrink-0 text-muted-foreground" />
            <span className="font-medium">{when}</span>
            <ArrowRight className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 text-right font-medium text-primary">{then}</span>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Connection({ demo, state }: Ctx) {
  return (
    <div className="max-w-3xl">
      <Title action={<Badge variant="outline"><Database className="size-3" />Conexión de ejemplo</Badge>}>{demo.world.erpName}</Title>
      <Card className="flex-row items-center gap-3 px-4" title="Apagado: una persona valida cada pedido. Encendido: el sí del almacén graba el pedido">
        <FileCheck2 className="size-5 text-primary" />
        <label htmlFor="demo-writes" className="flex-1 font-medium">Grabar pedidos directo</label>
        <Switch id="demo-writes" checked={state.writes} onCheckedChange={demo.setWrites} />
      </Card>
      <Card className="mt-3 overflow-x-auto py-0">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-muted-foreground">
            <tr>{['Código', 'Producto', 'Neto', 'Stock'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {state.products.map((p) => (
              <tr key={p.code}>
                <td className="px-4 py-2.5 text-muted-foreground">{p.code}</td>
                <td className="px-4 py-2.5 font-medium">{p.name}</td>
                <td className="px-4 py-2.5 tabular-nums">{money(p.netPrice)}</td>
                <td className="px-4 py-2.5 tabular-nums">{quantity(p.stock ?? 0)} {p.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Alerts({ state, open }: Ctx) {
  return (
    <div className="max-w-3xl">
      <Title>Avisos</Title>
      <Card className="py-0">
        {state.alerts.length ? (
          <ul className="divide-y divide-border">
            {state.alerts.map((a, i) => (
              <li key={state.alerts.length - i}>
                <button type="button" onClick={() => open(a.shop)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60">
                  <AlertTriangle className="size-4 shrink-0 text-status-warning" />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.name}</span><span className="block truncate text-sm text-muted-foreground">{a.text}</span></span>
                </button>
              </li>
            ))}
          </ul>
        ) : <Empty>Nada por ahora</Empty>}
      </Card>
    </div>
  );
}
