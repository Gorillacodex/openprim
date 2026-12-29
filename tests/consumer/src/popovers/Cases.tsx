import { StrictMode, useEffect, useState, type ComponentProps } from 'react'
import {
  Button,
  Calendar,
  Checkbox,
  Combobox,
  type ComboboxOption,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DirectionProvider,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Form,
  Input,
  RadioGroup,
  Select,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToastProvider,
  Tooltip,
} from '@openprim/ui-primitives'

/** What happened, for the tests to read. */
export const said: string[] = []
const say = (text: string) => () => { said.push(text) }

function File() {
  const [checked, setChecked] = useState(false)
  const [size, setSize] = useState('small')
  return (
    <DropdownMenu onOpenChange={(open) => said.push(open ? 'opened' : 'closed')}>
      <DropdownMenuTrigger>File</DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Fruit</DropdownMenuLabel>
        <DropdownMenuItem disabled onSelect={say('Acai')}>Acai</DropdownMenuItem>
        <DropdownMenuItem onSelect={say('Apple')}>Apple</DropdownMenuItem>
        <DropdownMenuItem disabled onSelect={say('Avocado')}>Avocado</DropdownMenuItem>
        <DropdownMenuItem onSelect={say('Banana')}>Banana</DropdownMenuItem>
        <DropdownMenuItem onSelect={say('Lemon')} textValue="Zest">Lemon</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={checked} onCheckedChange={setChecked} onSelect={(event) => event.preventDefault()}>Peeled</DropdownMenuCheckboxItem>
        <DropdownMenuRadioGroup value={size} onValueChange={setSize}>
          <DropdownMenuRadioItem value="small">Small</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="large">Large</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuItem disabled>Zucchini</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Edit() {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild><Button>Edit</Button></DropdownMenuTrigger>
      <DropdownMenuContent className="closing-slowly">
        <DropdownMenuItem asChild><a href="#there">Go there</a></DropdownMenuItem>
        <DropdownMenuItem>Undo</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The menu goes away together with what it deletes. */
function Row() {
  const [there, setThere] = useState(true)
  useEffect(() => { Object.assign(window, { removeRow: () => setThere(false) }) }, [])
  if (!there) return <p>Deleted</p>
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Row</DropdownMenuTrigger>
      <DropdownMenuContent><DropdownMenuItem onSelect={() => setThere(false)}>Delete</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>
  )
}

function Dialogs() {
  const [open, setOpen] = useState(false)
  const [size, setSize] = useState<string | number>('s')
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setOpen(true)}>Rename</DropdownMenuItem>
          <Dialog>
            <DialogTrigger asChild><DropdownMenuItem onSelect={(event) => event.preventDefault()}>Share</DropdownMenuItem></DialogTrigger>
            <DialogContent><DialogTitle>Sharing</DialogTitle><DialogDescription>Out of the menu</DialogDescription><input aria-label="With" /></DialogContent>
          </Dialog>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent><DialogTitle>Renaming</DialogTitle><DialogDescription>After the menu</DialogDescription><input aria-label="Name" /></DialogContent>
      </Dialog>
      <Dialog>
        <DialogTrigger>Settings</DialogTrigger>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>With a menu in it</DialogDescription>
          <DropdownMenu>
            <DropdownMenuTrigger>Theme</DropdownMenuTrigger>
            <DropdownMenuContent><DropdownMenuItem>Light</DropdownMenuItem><DropdownMenuItem>Dark</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
          <Tooltip content="Kept for you"><button type="button">Info</button></Tooltip>
          <Select label="Size" value={size} onValueChange={setSize} options={[{ value: 's', label: 'Small' }, { value: 'l', label: 'Large' }]} />
        </DialogContent>
      </Dialog>
    </>
  )
}

function Small({ name, ...content }: { name: string } & ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>{name}</DropdownMenuTrigger>
      <DropdownMenuContent {...content}><DropdownMenuItem>One of them</DropdownMenuItem><DropdownMenuItem>Another one</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>
  )
}

function Places() {
  return (
    <>
      <div data-testid="box" style={{ height: 120, width: 200, overflow: 'auto', transform: 'translateX(20px)' }}>
        <div style={{ height: 400, paddingTop: 60, whiteSpace: 'nowrap', textTransform: 'uppercase' }}><Small name="Boxed" side="right" align="start" /></div>
      </div>
      <div style={{ position: 'fixed', bottom: 4, insetInlineEnd: 4 }}><Small name="Corner" align="start" /></div>
      <div dir="rtl" style={{ width: 400 }}><DirectionProvider dir="rtl"><Small name="From the right" align="start" /></DirectionProvider></div>
    </>
  )
}

/** What a menu stands in, and what stands in a menu. */
function Around() {
  const [unit, setUnit] = useState<string | number>('m')
  return (
    <form onSubmit={(event) => { event.preventDefault(); said.push('sent') }}>
      <label>
        <input type="checkbox" aria-label="Around" />
        <DropdownMenu>
          <DropdownMenuTrigger>Filled</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem asChild onSelect={say('Bare')}><button>Bare</button></DropdownMenuItem>
            <DropdownMenuItem onSelect={() => document.getElementById('elsewhere')!.focus()}>Go on there</DropdownMenuItem>
            <input aria-label="Filter" />
            <Select label="Unit" value={unit} onValueChange={setUnit} options={[{ value: 'm', label: 'Metre' }, { value: 'f', label: 'Foot' }]} />
            <DropdownMenu>
              <DropdownMenuTrigger>Deeper</DropdownMenuTrigger>
              <DropdownMenuContent side="right"><DropdownMenuItem onSelect={say('Deep')}>Deep</DropdownMenuItem></DropdownMenuContent>
            </DropdownMenu>
          </DropdownMenuContent>
        </DropdownMenu>
      </label>
      <input id="elsewhere" aria-label="Elsewhere" />
    </form>
  )
}

function Long() {
  return (
    <DropdownMenu>
      <Tooltip content="Many of them"><DropdownMenuTrigger>Long</DropdownMenuTrigger></Tooltip>
      <DropdownMenuContent>{Array.from({ length: 60 }, (_, row) => <DropdownMenuItem key={row}>{`Row ${row}`}</DropdownMenuItem>)}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The other parts that keep a state of their own. */
function Others() {
  const [fruit, setFruit] = useState<string | number>('apple')
  const [city, setCity] = useState<ComboboxOption | null>(null)
  const [day, setDay] = useState<Date | undefined>(new Date(2026, 11, 15))
  return (
    <>
      <Select label="Fruit" value={fruit} onValueChange={setFruit} options={[{ value: 'apple', label: 'Apple' }, { value: 'banana', label: 'Banana' }]} />
      <Checkbox label="News" />
      <Switch label="Loud" />
      <RadioGroup label="Plan" defaultValue="free" options={[{ value: 'free', label: 'Free' }, { value: 'pro', label: 'Pro' }]} />
      <ToastProvider><Button done="Sent" onClick={() => Promise.resolve()}>Submit</Button></ToastProvider>
      <Combobox label="City" options={[{ value: 'oslo', label: 'Oslo' }, { value: 'rome', label: 'Rome' }]} value={city} onValueChange={setCity} />
      <DataTable caption="Rivers" rows={[{ id: 'Nile' }, { id: 'Rhine' }]} columns={[{ id: 'id', header: 'Name' }]} search="Search rivers" />
      <Form onSubmit={(data) => { said.push(String(data.get('email'))) }}><Field label="Email" name="email"><Input /></Field><Button type="submit">Save it</Button></Form>
      <Tabs defaultValue="a"><TabsList><TabsTrigger value="a">First</TabsTrigger><TabsTrigger value="b">Second</TabsTrigger></TabsList><TabsContent value="a">Text one</TabsContent><TabsContent value="b">Text two</TabsContent></Tabs>
      <Calendar value={day} onValueChange={setDay} />
      <output>{day?.getDate()}</output>
    </>
  )
}

export type PageName = 'index' | 'open' | 'others'

export function Cases({ page }: { page: PageName }) {
  return (
    <StrictMode>
      {page === 'open' && <DropdownMenu defaultOpen><DropdownMenuTrigger>Open</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>There at once</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
      {page === 'others' && <main><Dialogs /><Others /></main>}
      {page === 'index' && (
        <main style={{ display: 'grid', gap: 12, justifyItems: 'start', padding: '60px 40px 1000px' }}>
          <div style={{ display: 'flex', gap: 60 }}>
            <File />
            <Edit />
            <button type="button" onClick={say('after')}>After</button>
            <Row />
            <Dialogs />
            <Around />
            <Long />
          </div>
          <div style={{ height: 420 }} />
          <div style={{ display: 'flex', gap: 60 }}>
            <button type="button">First</button>
            <Tooltip content="Saved by itself, also offline"><button type="button" onClick={say('save')}>Save</button></Tooltip>
            <Tooltip content="Sent to all" side="bottom"><button type="button">Send</button></Tooltip>
            <Tooltip content="More of it"><button type="button" aria-describedby="own">Described</button></Tooltip>
            <span id="own">Own words</span>
          </div>
          <Places />
        </main>
      )}
    </StrictMode>
  )
}
