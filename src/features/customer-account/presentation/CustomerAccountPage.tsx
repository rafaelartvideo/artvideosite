import { useEffect, useRef, useState, type FormEvent } from "react";
import { useReducedMotion } from "motion/react";
import { Link } from "react-router";
import {
  ArrowLeft, ArrowRight, CheckCircle2, ClipboardList, Eye, EyeOff, FileText,
  Heart, IdCard, FileSignature, LoaderCircle, LockKeyhole, LogOut, Mail, MapPin, Package, Phone, ShieldCheck, UserRound,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { formatCpf, formatDateTime, isValidCpf } from "@/shared/domain/formatters";
import { formatSitePhone } from "../infrastructure/customer-account-settings.repository";
import { CustomerAddresses } from "./CustomerAddresses";
import { CustomerFavorites } from "./CustomerFavorites";
import { CustomerProfile } from "./CustomerProfile";
import { CustomerAccountLoading } from "./CustomerAccountLoading";
import { CustomerCpfLoginPanel, type CustomerLoginMethod } from "./CustomerCpfLoginPanel";
import { CustomerWhatsAppVerification } from "./CustomerWhatsAppVerification";
import { customerAccessRequest } from "@/lib/customer-access";
import { validateRegistration, validateRegistrationField, type RegistrationField, type RegistrationErrors } from "../domain/customer-registration-validation";
import { CustomerCrmHistory } from "./CustomerCrmHistory";
import { CustomerSignatures } from "./CustomerSignatures";
import { useCustomerSignatures } from "../application/useCustomerSignatures";
import {
  activateCustomerAccount, getCustomerPortal,
  type CustomerPortal, type CustomerPortalItem, type CustomerActivation,
} from "../infrastructure/customer-account.repository";

type AuthMode = "login" | "register" | "email_sent";
type Tab = "overview" | "orders" | "quotes" | "service_orders" | "signatures" | "addresses" | "favorites" | "profile";
type AccountState = CustomerActivation["status"] | "anonymous" | "loading" | "ready" | "error";
const inputClass = "h-12 w-full rounded-xl border border-[#dbe5f2] bg-[#fbfcff] px-4 text-[14px] text-[#132b4a] outline-none transition-[border-color,box-shadow] placeholder:text-[#9aabc0] focus:border-[var(--art-primary)] focus:bg-white focus:ring-[3px] focus:ring-blue-500/10";
const primaryClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--art-primary)] px-5 text-sm font-semibold text-white shadow-[0_5px_14px_rgba(23,77,162,.14)] transition-[background-color,box-shadow] hover:bg-blue-800 hover:shadow-[0_7px_18px_rgba(23,77,162,.2)] disabled:cursor-not-allowed disabled:opacity-60";
const authLabelClass = "block text-[12px] font-medium text-[#344d6a]";
const authInputClass = "h-11 w-full rounded-lg border border-[#dbe3ee] bg-white pl-10 pr-3.5 text-[13px] text-[#1b3353] outline-none transition-[border-color,box-shadow] placeholder:text-[#a0aebe] focus:border-[var(--art-primary)] focus:ring-2 focus:ring-blue-500/10";
const authButtonClass = "inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[var(--art-primary)] px-5 text-[12.5px] font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60";
const secondaryClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#dce5f1] bg-white px-4 text-sm font-semibold text-[#254360] transition-colors hover:bg-[#f3f7fc]";
const cardClass = "rounded-xl border border-[#e2e8f1] bg-white p-5 shadow-[0_5px_24px_rgba(15,42,83,.035)]";

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : formatDateTime(date);
}
function displayAmount(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : null;
}
function statusLabel(value: string) {
  const states: Record<string, string> = {
    pending: "Aguardando pagamento", awaiting_payment: "Aguardando pagamento",
    paid: "Pagamento confirmado", approved: "Aprovado",
    processing: "Em preparação", shipped: "Enviado", delivered: "Entregue",
    cancelled: "Cancelado", canceled: "Cancelado", refunded: "Reembolsado",
    ready_for_pickup: "Pronto para retirada", picked_up: "Retirado",
    in_transit: "Em transporte", awaiting_pickup: "Aguardando retirada",
  };
  return states[value?.toLowerCase()] || value || "Em acompanhamento";
}

function EmptyHistory({ title, description }: { title: string; description: string }) {
  return <div className={"flex flex-col items-center justify-center py-12 text-center " + cardClass}>
    <ClipboardList size={29} className="mb-3 text-[#8ba1bd]" />
    <p className="text-sm font-bold text-[#173450]">{title}</p>
    <p className="mt-1 max-w-sm text-[13px] leading-6 text-[#73839a]">{description}</p>
  </div>;
}
function RecordList({ items, kind }: { items: CustomerPortalItem[]; kind: "orders" | "quotes" }) {
  if (!items.length) return <EmptyHistory
    title={kind === "orders" ? "Nenhum pedido encontrado" : "Nenhum orçamento encontrado"}
    description="Assim que você fizer uma compra ou solicitar um orçamento, os detalhes aparecerão aqui." />;
  return <div className="grid gap-3">
    {items.map(item => <article key={item.id} className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8090a7]">
            {kind === "orders" ? "Pedido" : "Orçamento"} {item.number || "—"}
          </p>
          <h3 className="mt-1 break-words text-sm font-bold text-[#10213d]">
            {kind === "orders" ? item.product_name || "Produtos da compra" : item.description || "Solicitação"}
          </h3>
          <p className="mt-1 text-xs text-[#8190a5]">Registrado em {displayDate(item.created_at)}</p>
        </div>
        <span className="rounded-full bg-[#eef4ff] px-3 py-1.5 text-[11px] font-semibold text-[#244b9b]">{statusLabel(item.status)}</span>
      </div>
      {(kind === "orders" && (displayAmount(item.total) || item.delivery_status)) && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e9edf5] pt-3 text-xs text-[#61748e]">
        <span>{item.delivery_status ? "Entrega: " + statusLabel(item.delivery_status) : "Pedido registrado"}</span>
        {displayAmount(item.total) && <strong className="text-sm text-[#1e3959]">{displayAmount(item.total)}</strong>}
      </div>}
    </article>)}
  </div>;
}




function AccountEntryShell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-[420px] rounded-xl border border-[#e1e7f0] bg-white px-6 py-7 shadow-[0_8px_30px_rgba(17,40,77,.045)] sm:px-8 sm:py-8">
    {children}
  </div>;
}

const authIconClass = "pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#91a1b6]";


export function CustomerAccountPage() {
  const { session, loading: authLoading } = useAuth();
  const reduceMotion = useReducedMotion();
  const accountContentRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<AuthMode>("login");
  const [loginMethod, setLoginMethod] = useState<CustomerLoginMethod>("password");
  const [passwordRecovery, setPasswordRecovery] = useState(() => new URLSearchParams(window.location.search).has("recovery"));
  const [tab, setTab] = useState<Tab>("overview");
  const [state, setState] = useState<AccountState>("loading");
  const [portal, setPortal] = useState<CustomerPortal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [cpf, setCpf] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [registrationErrors, setRegistrationErrors] = useState<RegistrationErrors>({});
  const [registrationChallenge, setRegistrationChallenge] = useState("");
  const [siteCpfTicket, setSiteCpfTicket] = useState("");
  const siteCpfProofCacheRef = useRef<{ key: string; ticket: string; until: number } | null>(null);
  const [registrationCode, setRegistrationCode] = useState("");
  const [registrationCooldown, setRegistrationCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const userId = session?.user?.id;
  // Compartilha o cache da listagem: o total na visão geral sempre corresponde às assinaturas do cliente verificado.
  const signaturesQuery = useCustomerSignatures(userId, Boolean(portal?.crm_access));
  const registrationValues = { name, cpf, phone, email, password, confirmPassword };
  const registrationError = (field: RegistrationField) => registrationErrors[field];
  function clearRegistrationError(field: RegistrationField) {
    setRegistrationErrors(current => ({ ...current, [field]: undefined }));
  }
  function checkRegistrationField(field: RegistrationField) {
    setRegistrationErrors(current => ({
      ...current, [field]: validateRegistrationField(field,registrationValues),
    }));
  }
  useEffect(() => {
    if (registrationCooldown <= 0) return;
    const timer = window.setInterval(() => setRegistrationCooldown(value => Math.max(0,value-1)),1000);
    return () => window.clearInterval(timer);
  }, [registrationCooldown > 0]);
  // O cliente do site não precisa aguardar o carregamento das permissões do CRM.
  const waitingForSession = authLoading && !userId;

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange(event => {
      if (event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (waitingForSession) return;
    if (!userId) {
      setPortal(null);
      
      setState("anonymous");
      return;
    }
    let cancelled = false;
    setState("loading");
    setError("");
    (async () => {
      try {
        const activated = await activateCustomerAccount();
        if (cancelled) return;
        if (activated.status !== "linked") {
          setState(activated.status);
          
          return;
        }
        const data = await getCustomerPortal();
        if (cancelled) return;
        setPortal(data);
        setState(data.status === "ready" ? "ready" : data.status === "unlinked" ? "needs_review" : "verify_email");
        
      } catch {
        if (!cancelled) {
          setState("error");
          
          setError("Não foi possível carregar sua conta. Tente novamente.");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [userId, waitingForSession, refreshIndex]);


  async function validateSiteCpfName(fullName: string, document: string): Promise<string> {
    const normalizedName=fullName.trim().replace(/\s+/g," ");
    const digits=document.replace(/\D/g,"");
    const cacheKey=digits+":"+normalizedName.toLocaleLowerCase("pt-BR");
    const cached=siteCpfProofCacheRef.current;
    if(cached && cached.key===cacheKey && cached.until>Date.now())return cached.ticket;
    const result=await customerAccessRequest<{required:boolean;ticket?:string}>("registration_identity",{
      name:normalizedName,cpf:digits,
    });
    if(!result.required)return "";
    if(!result.ticket)throw new Error("Não foi possível confirmar o CPF. Tente novamente.");
    siteCpfProofCacheRef.current={key:cacheKey,ticket:result.ticket,until:Date.now()+10*60_000};
    return result.ticket;
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const errors=validateRegistration(registrationValues);
    setRegistrationErrors(errors);
    if(Object.values(errors).some(Boolean))return;
    setBusy(true);
    try {
      if (registrationChallenge) {
        if(!/^\d{6}$/.test(registrationCode)) {
          setError("Digite os seis dígitos do código enviado pelo WhatsApp.");
          return;
        }
        const result=await customerAccessRequest("registration_verify",{
          challenge_id:registrationChallenge, code:registrationCode,cpf,name,phone,password,site_cpf_ticket:siteCpfTicket,
        });
        const {error:verificationError}=await supabase.auth.verifyOtp({
          token_hash:result.token_hash,type:"magiclink",
        });
        if(verificationError)throw verificationError;
        siteCpfProofCacheRef.current=null;
        setPassword("");setConfirmPassword("");setRegistrationCode("");setRegistrationChallenge("");
      } else if(!email.trim()) {
        const ticket=await validateSiteCpfName(name,cpf);
        setSiteCpfTicket(ticket);
        const result=await customerAccessRequest("registration_send",{phone,cpf,name,site_cpf_ticket:ticket});
        setRegistrationChallenge(result.challenge_id);
        setRegistrationCode("");
        setRegistrationCooldown(60);
      } else {
        const ticket=await validateSiteCpfName(name,cpf);
        setSiteCpfTicket(ticket);
        const {error:signupError}=await supabase.auth.signUp({
          email:email.trim().toLowerCase(),
          password,
          options:{
            emailRedirectTo:window.location.origin+"/minha-conta",
            data:{registration_origin:"artvideo_customer",full_name:name.trim(),phone:phone.replace(/\D/g,""),cpf:cpf.replace(/\D/g,""),site_cpf_ticket:ticket},
          },
        });
        if(signupError)throw signupError;
        siteCpfProofCacheRef.current=null;
        setPassword("");setConfirmPassword("");
        setMode("email_sent");
      }
    } catch(failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível concluir sua solicitação.");
    } finally {
      setBusy(false);
    }
  }

  async function resendRegistrationCode() {
    if(busy || registrationCooldown>0 || !registrationChallenge)return;
    setBusy(true);setError("");
    try {
      await customerAccessRequest("resend",{challenge_id:registrationChallenge});
      setRegistrationCode("");setRegistrationCooldown(60);
    } catch(failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível reenviar o código.");
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) return setError("A senha deve ter no mínimo 8 caracteres.");
    if (password !== confirmPassword) return setError("As senhas não coincidem.");
    setBusy(true);
    setError("");
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword("");
      setConfirmPassword("");
      setPasswordRecovery(false);
      window.history.replaceState(window.history.state, "", "/minha-conta");
      setRefreshIndex(index => index + 1);
    } catch {
      setError("Não foi possível atualizar sua senha. Solicite um novo link.");
    } finally {
      setBusy(false);
    }
  }

  async function completeAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (name.trim().split(/\s+/).length < 2) return setError("Informe seu nome completo.");
    if (!isValidCpf(cpf)) return setError("Informe um CPF válido.");
    if (!/^\d{10,11}$/.test(phone.replace(/\D/g, ""))) return setError("Informe um WhatsApp com DDD válido.");
    setBusy(true);
    setError("");
    try {
      if(state==="cpf_verification_required"){
        const ticket=await validateSiteCpfName(name,cpf);
        if(ticket){
          const {error:updateError}=await supabase.auth.updateUser({
            data:{site_cpf_ticket:ticket,full_name:name.trim(),cpf:cpf.replace(/\D/g,"")},
          });
          if(updateError)throw updateError;
        }
      }
      const result = await activateCustomerAccount(name.trim(), phone.trim(), cpf.trim());
      if (result.status === "linked") setRefreshIndex(index => index + 1);
      else if (result.status === "invalid_phone") setError("Informe um telefone com DDD válido.");
      else if (result.status === "invalid_cpf") setError("CPF inválido. Verifique os números informados.");
      else setState(result.status);
    } catch {
      setError("Não foi possível completar o cadastro. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await supabase.auth.signOut({ scope: "local" });
      setPortal(null);
      
      setState("anonymous");
      setMode("login");
    } finally {
      setBusy(false);
    }
  }

  function selectAccountTab(nextTab: Tab) {
    setTab(nextTab);
    if (window.innerWidth < 1024) {
      window.requestAnimationFrame(() => accountContentRef.current?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      }));
    }
  }

  const headings: Record<Tab, string> = {
    overview: "Visão geral", orders: "Meus pedidos",
    quotes: "Meus orçamentos", service_orders:"Minhas Ordens de Serviços", signatures:"Assinaturas", addresses: "Meus endereços", favorites: "Meus favoritos", profile: "Meus dados",
  };
  const orders = portal?.orders || [];
  const quotes = portal?.quotes || [];
  const greeting = new Date().getHours() < 12 ? "Bom dia" : new Date().getHours() < 18 ? "Boa tarde" : "Boa noite";
  const firstName = portal?.customer?.name?.trim().split(/\s+/)[0] || "";
  const displayName = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1) : "";

  return <div className="min-h-[65vh] bg-[#f6f8fc] pb-16">
    <div className={"mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 " + (state === "anonymous" && !passwordRecovery ? "flex min-h-[68vh] items-center justify-center py-10 sm:py-14" : "pt-9")}>
      {userId && !passwordRecovery && state === "ready" && <div className="mb-7">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[24px] font-bold tracking-tight text-[#122947] sm:text-[27px]">Minha conta</h1>
          <button type="button" title="Sair da conta" aria-label="Sair da conta"
            className={secondaryClass + " h-10 min-w-10 !px-2.5 sm:!px-4"} onClick={() => void signOut()} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin"/> : <LogOut size={17}/>}
            <span className="hidden sm:inline">Sair da conta</span>
          </button>
        </div>
        <p className="mt-2 text-sm text-[#657a95]">Seus pedidos e orçamentos em um só lugar.</p>
      </div>}

      {passwordRecovery && userId && !waitingForSession ? <div className={"mx-auto max-w-md " + cardClass}>
        <h2 className="text-xl font-bold text-[#173450]">Criar nova senha</h2>
        <p className="mt-2 text-sm text-[#6b8098]">Escolha uma senha com pelo menos 8 caracteres.</p>
        <form onSubmit={event => void updatePassword(event)} className="mt-5 space-y-4">
          <label className="block text-xs font-semibold text-[#294361]">Nova senha
            <span className="relative mt-1.5 block"><input className={inputClass + " !mt-0 pr-11"} type={showPassword ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={8} required/><button type="button" onClick={() => setShowPassword(x => !x)} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} className="absolute inset-y-0 right-2 flex items-center px-2 text-[#778da6]">{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button></span>
          </label>
          <label className="block text-xs font-semibold text-[#294361]">Confirmar nova senha
            <span className="relative mt-1.5 block"><input className={inputClass + " !mt-0 pr-11"} type={showConfirmPassword ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required/><button type="button" onClick={() => setShowConfirmPassword(x => !x)} aria-label={showConfirmPassword ? "Ocultar confirmação" : "Mostrar confirmação"} className="absolute inset-y-0 right-2 flex items-center px-2 text-[#778da6]">{showConfirmPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button></span>
          </label>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <button className={"w-full " + primaryClass} type="submit" disabled={busy}>{busy ? <LoaderCircle size={19} className="animate-spin" aria-label="Salvando..."/> : "Salvar nova senha"}</button>
        </form>
      </div> : (waitingForSession || state === "loading") ? <CustomerAccountLoading/> :
      state === "anonymous" ? <AccountEntryShell>
        <div>
            {mode === "email_sent" ? <div className="py-3 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#eef8f2] text-[#23815b]"><CheckCircle2 size={24} strokeWidth={1.8}/></div>
              <h1 className="mt-4 text-[21px] font-semibold tracking-[-.035em] text-[#172d4b]">Verifique seu e-mail</h1>
              <p className="mx-auto mt-2 max-w-[320px] text-[13px] leading-6 text-[#6a7e96]">Se o endereço estiver disponível, enviaremos as orientações para você. Confira também o spam.</p>
              <button type="button" onClick={() => { setMode("login"); setError(""); }} className={"mt-6 w-full " + authButtonClass}>Voltar ao login</button>
            </div> : <>
              <div className="relative mb-6 text-center">
                {mode === "login" && loginMethod !== "password" && <button type="button"
                  onClick={() => setLoginMethod("password")}
                  aria-label="Voltar para entrar com senha"
                  title="Voltar para entrar com senha"
                  className="absolute left-0 top-0 inline-flex h-7 w-7 items-center justify-center rounded-md text-[#5b718f] transition-colors hover:bg-[#edf2f9] hover:text-[var(--art-primary)] focus-visible:outline-2 focus-visible:outline-[var(--art-primary)]">
                  <ArrowLeft size={18} aria-hidden="true"/>
                </button>}
                <h1 className="px-8 text-[19px] font-semibold tracking-[-.03em] text-[#142d4e] sm:text-[20px]">
                  {mode === "register" ? "Criar uma conta" : loginMethod === "recovery" ? "Recuperar senha" : loginMethod === "code" ? "Entrar com código" : "Entrar na sua conta"}
                </h1>
                <p className="mt-1.5 text-[12.5px] leading-5 text-[#6c8099]">
                  {mode === "register" ? "Preencha seus dados para começar." : loginMethod === "recovery"
                    ? "Confirme sua identidade para criar uma nova senha." : loginMethod === "code"
                      ? "Acesse sua conta usando um código enviado ao WhatsApp." : "Acompanhe seus pedidos, serviços e orçamentos."}
                </p>
              </div>
              {mode === "login" ? <CustomerCpfLoginPanel
                method={loginMethod}
                onMethodChange={setLoginMethod}
                onRecoveryVerified={() => { setPasswordRecovery(true); setError(""); }} /> :
              registrationChallenge ? <form onSubmit={event => void submitAuth(event)} noValidate className="space-y-4">
                <p className="text-center text-[13px] leading-5 text-[#60758e]">Enviamos um código ao seu WhatsApp. Digite os seis números para criar sua conta.</p>
                <label htmlFor="registration-otp" className={authLabelClass}>Código de segurança <span className="text-red-600">*</span></label>
                <div className="relative cursor-text">
                  <div className="grid grid-cols-6 gap-2" aria-hidden="true">
                    {Array.from({length:6},(_,index)=><div key={index} className={"flex h-11 items-center justify-center rounded-lg border bg-white text-lg font-semibold tabular-nums "+(index===registrationCode.length?"border-[var(--art-primary)]":"border-[#dbe3ee]")}>{registrationCode[index]||""}</div>)}
                  </div>
                  <input id="registration-otp" autoComplete="one-time-code" inputMode="numeric" maxLength={6}
                    value={registrationCode} onChange={event=>{setRegistrationCode(event.target.value.replace(/\D/g,"").slice(0,6));setError("");}}
                    className="absolute inset-0 h-full w-full opacity-0" aria-label="Código recebido no WhatsApp"/>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#60758e]">
                  <span>Expira em 30 minutos.</span>
                  <button type="button" disabled={busy||registrationCooldown>0} onClick={()=>void resendRegistrationCode()}
                    className="!text-[11px] font-medium text-[var(--art-primary)] disabled:text-[#91a0b3]">
                    {registrationCooldown>0?"Reenviar em "+registrationCooldown+"s":"Reenviar código"}
                  </button>
                </div>
                {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}
                <button type="submit" disabled={busy||registrationCode.length!==6} className={"w-full "+authButtonClass}>
                  {busy?<LoaderCircle size={19} className="animate-spin" aria-label="Validando..."/>:"Confirmar e criar conta"}
                </button>
                <button type="button" disabled={busy} onClick={()=>{setRegistrationChallenge("");setRegistrationCode("");setSiteCpfTicket("");setError("");}} className="block w-full text-center !text-xs font-medium text-[var(--art-primary)] hover:underline">Alterar dados</button>
              </form> : <form onSubmit={event => void submitAuth(event)} noValidate className="space-y-4">
                {mode === "register" && <>
                  <label className={authLabelClass}>Nome completo <span className="text-red-600">*</span>
                    <span className="relative mt-1.5 block">
                      <UserRound size={17} className={authIconClass}/>
                      <input className={authInputClass + (registrationError("name")?" !border-red-500":"")} value={name} onChange={event => {setName(event.target.value);setSiteCpfTicket("");clearRegistrationError("name");}} onBlur={() => checkRegistrationField("name")} autoComplete="name" maxLength={120} placeholder="Seu nome completo" aria-invalid={!!registrationError("name")}/>
                    </span>
                    {registrationError("name")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("name")}</span>}
                  </label>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className={authLabelClass}>CPF <span className="text-red-600">*</span>
                      <span className="relative mt-1.5 block">
                        <IdCard size={17} className={authIconClass}/>
                        <input className={authInputClass+(registrationError("cpf")?" !border-red-500":"")} value={formatCpf(cpf)} onChange={event => {setCpf(event.target.value.replace(/\D/g,"").slice(0,11));setSiteCpfTicket("");clearRegistrationError("cpf");}} onBlur={()=>checkRegistrationField("cpf")} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" maxLength={14} aria-invalid={!!registrationError("cpf")}/>
                      </span>
                      {registrationError("cpf")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("cpf")}</span>}
                    </label>
                    <label className={authLabelClass}>WhatsApp <span className="text-red-600">*</span>
                      <span className="relative mt-1.5 block">
                        <Phone size={17} className={authIconClass}/>
                        <input className={authInputClass+(registrationError("phone")?" !border-red-500":"")} type="tel" inputMode="tel" value={formatSitePhone(phone)} onChange={event => {setPhone(event.target.value.replace(/\D/g,"").slice(0,11));clearRegistrationError("phone");}} onBlur={()=>checkRegistrationField("phone")} autoComplete="tel" placeholder="(00) 00000-0000" aria-invalid={!!registrationError("phone")}/>
                      </span>
                      {registrationError("phone")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("phone")}</span>}
                    </label>
                  </div>
                </>}
                <label className={authLabelClass}>E-mail <span className="text-[11px] font-normal text-[#8495ab]">(opcional)</span>
                  <span className="relative mt-1.5 block">
                    <Mail size={17} className={authIconClass}/>
                    <input className={authInputClass+(registrationError("email")?" !border-red-500":"")} type="email" value={email} onChange={event => {setEmail(event.target.value);clearRegistrationError("email");}} onBlur={()=>checkRegistrationField("email")} autoComplete="email" placeholder="voce@exemplo.com" aria-invalid={!!registrationError("email")}/>
                  </span>
                  {registrationError("email")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("email")}</span>}
                </label>
                <label className={authLabelClass}>
                  <span className="flex items-center justify-between gap-2">
                    <span>Senha <span className="text-red-600">*</span></span>
                    
                  </span>
                  <span className="relative mt-1.5 block">
                    <LockKeyhole size={17} className={authIconClass}/>
                    <input className={authInputClass + " pr-11" + (registrationError("password")?" !border-red-500":"")} type={showPassword ? "text" : "password"} value={password} onChange={event => {setPassword(event.target.value);clearRegistrationError("password");clearRegistrationError("confirmPassword");}} onBlur={()=>checkRegistrationField("password")} autoComplete="new-password" aria-invalid={!!registrationError("password")} placeholder={mode === "register" ? "Pelo menos 8 caracteres" : "Sua senha"}/>
                    <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} className="absolute inset-y-0 right-2 flex items-center px-2 text-[#778da6] hover:text-[var(--art-primary)]">{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
                  </span>
                  {registrationError("password")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("password")}</span>}
                </label>
                {mode === "register" && <label className={authLabelClass}>Confirmar senha <span className="text-red-600">*</span>
                  <span className="relative mt-1.5 block">
                    <LockKeyhole size={17} className={authIconClass}/>
                    <input className={authInputClass + " pr-11" + (registrationError("confirmPassword")?" !border-red-500":"")} type={showConfirmPassword ? "text" : "password"} value={confirmPassword} onChange={event => {setConfirmPassword(event.target.value);clearRegistrationError("confirmPassword");}} onBlur={()=>checkRegistrationField("confirmPassword")} autoComplete="new-password" placeholder="Repita sua senha" aria-invalid={!!registrationError("confirmPassword")}/>
                    <button type="button" onClick={() => setShowConfirmPassword(value => !value)} aria-label={showConfirmPassword ? "Ocultar confirmação" : "Mostrar confirmação"} className="absolute inset-y-0 right-2 flex items-center px-2 text-[#778da6] hover:text-[var(--art-primary)]">{showConfirmPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
                  </span>
                  {registrationError("confirmPassword")&&<span role="alert" className="mt-1 block text-[11px] text-red-600">{registrationError("confirmPassword")}</span>}
                </label>}
                {error && <p role="alert" className="rounded-lg bg-[#fff1f1] px-3 py-2.5 text-[12px] text-[#ab3232]">{error}</p>}
                <button type="submit" disabled={busy} className={"mt-1 w-full " + authButtonClass}>
                  {busy ? <LoaderCircle size={19} className="animate-spin" aria-label="Processando..."/> : "Criar conta"}
                </button>
              </form>}
              {mode === "register" && !registrationChallenge && <p className="mt-3 text-center text-[11.5px] leading-5 text-[#8999aa]">Se informar um e-mail, enviaremos uma confirmação por ele. Sem e-mail, a confirmação será pelo WhatsApp.</p>}
              {(mode === "register" || loginMethod === "password") && <div className="mt-5 border-t border-[#edf0f4] pt-4 text-center text-[12px] text-[#73849a]">
                {mode === "register" ? "Já tem uma conta?" : "Ainda não tem uma conta?"}{" "}
                <button type="button" onClick={() => {
                  setMode(mode === "register" ? "login" : "register");
                  setLoginMethod("password");
                  setError("");
                }} className="!text-xs font-medium leading-normal text-[var(--art-primary)] hover:underline">
                  {mode === "register" ? "Entrar" : "Criar conta"}
                </button>
              </div>}
            </>}
          </div>
      </AccountEntryShell> :
      state === "cpf_verification_required" || state === "needs_name" || state === "needs_cpf" || state === "invalid_cpf" || state === "invalid_phone" ? <div className={"mx-auto max-w-lg " + cardClass}>
        <h2 className="text-xl font-bold text-[#173450]">{state==="cpf_verification_required"?"Confirme seu nome e CPF":"Complete seu cadastro"}</h2>
        <p className="mt-2 text-sm text-[#657a95]">{state==="cpf_verification_required"?"Para concluir sua conta, precisamos conferir seu nome completo com os dados do CPF.":"Só precisamos de mais alguns dados para concluir sua conta."}</p>
        <form onSubmit={event => void completeAccount(event)} className="mt-5 space-y-4">
          <label className="block text-xs font-semibold text-[#294361]">Nome completo<input className={inputClass + " mt-1.5"} value={name} onChange={event => setName(event.target.value)} required minLength={3} maxLength={120}/></label>
          <label className="block text-xs font-semibold text-[#294361]">CPF<input className={inputClass + " mt-1.5"} value={formatCpf(cpf)} onChange={event => setCpf(event.target.value.replace(/\D/g, "").slice(0, 11))} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" maxLength={14} required/></label>
          <label className="block text-xs font-semibold text-[#294361]">WhatsApp<input className={inputClass + " mt-1.5"} value={formatSitePhone(phone)} onChange={event => setPhone(event.target.value.replace(/\D/g, "").slice(0, 11))} type="tel" required/></label>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className={"w-full " + primaryClass}>{busy ? <LoaderCircle size={19} className="animate-spin" aria-label="Salvando..."/> : "Concluir cadastro"}</button>
        </form>
      </div> :
      state === "verify_email" ? <div className={"mx-auto max-w-xl text-center " + cardClass}>
        <Mail className="mx-auto text-[var(--art-primary)]" size={34}/>
        <h2 className="mt-3 text-lg font-bold">Confirme seu e-mail</h2>
        <p className="mt-2 text-sm text-[#627b96]">Para proteger seus dados, confirme o e-mail antes de acessar seus pedidos e orçamentos do site.</p>
      </div> :
      state === "needs_review" ? <div className={"mx-auto max-w-xl text-center " + cardClass}>
        <ShieldCheck className="mx-auto text-[var(--art-primary)]" size={34}/>
        <h2 className="mt-3 text-lg font-bold">Precisamos confirmar seu cadastro</h2>
        <p className="mt-2 text-sm leading-6 text-[#627b96]">Precisamos conferir algumas informações. Nossa equipe poderá ajudar você a concluir seu cadastro.</p>
        <Link to="/contato" className={"mt-5 " + primaryClass}>Entrar em contato</Link>
      </div> :
      state === "error" || !portal?.customer ? <div className={"mx-auto max-w-lg text-center " + cardClass}>
        <h2 className="text-lg font-bold">Não foi possível abrir sua conta</h2>
        <p className="mt-2 text-sm text-[#667a92]">{error || "Tente novamente."}</p>
        <button type="button" onClick={() => setRefreshIndex(index => index + 1)} className={"mt-4 " + primaryClass}>Tentar novamente</button>
      </div> :
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        {!portal.crm_access && ["matched", "created", "approved"].includes(portal.match_status || "") &&
          <div className="lg:col-span-2">
            <CustomerWhatsAppVerification onVerified={() => setRefreshIndex(index => index + 1)} />
          </div>}
        <aside aria-label="Navegação da minha conta" className="flex w-full flex-col self-start overflow-hidden rounded-none border border-[#e2e8f1] bg-white">
          {([
            ["overview", "Visão geral", UserRound],
            ["orders", "Meus pedidos", Package],
            ...(portal.crm_access ? [["service_orders", "Minhas Ordens de Serviços", ClipboardList], ["signatures", "Assinaturas", FileText]] as const : []),
            ["quotes", "Meus orçamentos", FileText],
            ["addresses", "Meus endereços", MapPin],
            ["favorites", "Meus favoritos", Heart],
            ["profile", "Meus dados", ShieldCheck],
          ] as const).map(([key, label, Icon]) => <button key={key} type="button" onClick={() => selectAccountTab(key)}
            aria-current={tab === key ? "page" : undefined}
            className={"flex min-h-11 w-full items-center gap-2 border-l-[3px] px-4 text-left text-[13px] font-semibold transition-colors " + (tab === key ? "border-[var(--art-primary)] bg-[#eef3ff] text-[var(--art-primary)]" : "border-transparent text-[#627994] hover:bg-[#f5f7fb]")}>
            <Icon size={17}/> {label}
          </button>)}
        </aside>
        <div ref={accountContentRef} className="min-w-0 scroll-mt-[105px]">
          {tab !== "addresses" && tab !== "profile" && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-[20px] font-bold tracking-tight text-[#183250]">{tab === "overview" ? greeting + ", " + displayName + "!" : headings[tab]}</h2>
              <p className="mt-1 text-[13px] text-[#72849b]">{tab === "overview" ? "Que bom ter você aqui. Veja as novidades da sua conta." : tab === "favorites" ? "Os produtos que você salvou para encontrar mais facilmente." : tab === "orders" ? "Acompanhe suas compras feitas no site." : tab === "service_orders" ? "Consulte detalhes, andamento, fotos e documentos das suas OS." : tab === "signatures" ? "Assine documentos pendentes e consulte assinaturas concluídas." : "Acompanhe os orçamentos solicitados no site."}</p></div>
          </div>}
          {portal.match_status === "pending_review" && <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <ShieldCheck size={19} className="mt-0.5 shrink-0"/>
            <div><strong className="block">Seus dados estão em análise</strong>
              <p className="mt-1 text-xs leading-5">Estamos conferindo algumas informações do seu cadastro. Você pode continuar consultando suas compras e solicitações normalmente.</p>
            </div>
          </div>}
          {portal.match_status === "rejected" && <div className="mb-4 rounded-xl border border-[#dce5f1] bg-white p-4 text-sm text-[#536982]">Não conseguimos confirmar alguns dados do cadastro. Suas compras e solicitações continuam disponíveis.</div>}
          {tab === "overview" && <>
            <div className="grid gap-3 sm:grid-cols-2">
              {([{ label: "Pedidos", count: orders.length, icon: Package, target: "orders" },
                { label: "Orçamentos", count: quotes.length, icon: FileText, target: "quotes" },
                ...(portal.crm_access ? [
                  {label:"Ordens de serviço",count:portal.service_orders?.length||0,icon:ClipboardList,target:"service_orders"},
                  {label:"Assinaturas",count:signaturesQuery.isPending?"—":signaturesQuery.isError?"—":signaturesQuery.data?.length??0,icon:FileSignature,target:"signatures"},
                ] as const : [])] as const).map(({ label, count, icon: Icon, target }) =>
                <button type="button" key={target} onClick={() => selectAccountTab(target)} className={"flex items-center gap-3 text-left transition-colors hover:border-[#aabde2] " + cardClass}>
                  <span className="rounded-lg bg-[#eef4ff] p-3 text-[var(--art-primary)]"><Icon size={22}/></span>
                  <span><strong className="block text-xl text-[#153250]">{count}</strong><span className="text-xs text-[#72849b]">{label}</span></span>
                </button>)}
            </div>
            <div className="mt-5 grid items-start gap-4 lg:grid-cols-2">
              <section>
                <h3 className="mb-3 text-[13px] font-bold text-[#24405d]">Pedidos recentes</h3>
                {orders.length ? <RecordList kind="orders" items={orders.slice(0, 2)}/> :
                  <div className="rounded-xl border border-[#e3eaf3] bg-white p-6 text-center">
                    <Package size={24} className="mx-auto text-[#98acc4]"/>
                    <p className="mt-2 text-[12px] font-semibold text-[#24405d]">Nenhum pedido ainda</p>
                    <Link to="/loja" className="mt-2 inline-block text-[12px] font-semibold text-[var(--art-primary)] hover:underline">Explorar produtos</Link>
                  </div>}
              </section>
              <section>
                <h3 className="mb-3 text-[13px] font-bold text-[#24405d]">Orçamentos recentes</h3>
                {quotes.length ? <RecordList kind="quotes" items={quotes.slice(0, 2)}/> :
                  <div className="rounded-xl border border-[#e3eaf3] bg-white p-6 text-center">
                    <FileText size={24} className="mx-auto text-[#98acc4]"/>
                    <p className="mt-2 text-[12px] font-semibold text-[#24405d]">Nenhum orçamento ainda</p>
                    <Link to="/orcamento" className="mt-2 inline-block text-[12px] font-semibold text-[var(--art-primary)] hover:underline">Solicitar orçamento</Link>
                  </div>}
              </section>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => selectAccountTab("addresses")} className="flex min-h-14 items-center justify-between rounded-xl border border-[#e3eaf3] bg-white px-4 text-[12px] font-semibold text-[#254260] transition-colors hover:border-blue-200">
                <span className="flex items-center gap-2"><MapPin size={17} className="text-[var(--art-primary)]"/> Meus endereços</span><ArrowRight size={16} className="text-[#8195ae]"/>
              </button>
              <button type="button" onClick={() => selectAccountTab("favorites")} className="flex min-h-14 items-center justify-between rounded-xl border border-[#e3eaf3] bg-white px-4 text-[12px] font-semibold text-[#254260] transition-colors hover:border-blue-200">
                <span className="flex items-center gap-2"><Heart size={17} className="text-[var(--art-primary)]"/> Meus favoritos</span><ArrowRight size={16} className="text-[#8195ae]"/>
              </button>
            </div>
          </>}
          {tab === "orders" && <RecordList kind="orders" items={orders}/>}
          {tab === "service_orders" && <CustomerCrmHistory portal={portal}/>}
          {tab === "signatures" && userId && <CustomerSignatures userId={userId}/>}
          {tab === "addresses" && userId && <CustomerAddresses userId={userId}/>}
          {tab === "favorites" && <CustomerFavorites/>}

          {tab === "quotes" && <RecordList kind="quotes" items={quotes}/>}
          {tab === "profile" && userId && <CustomerProfile userId={userId} email={portal.customer.email}
             emailVerified={Boolean(session?.user?.email_confirmed_at)} crmAccess={Boolean(portal.crm_access)}
             onSaved={(fullName, pendingReview) => setPortal(current => current ? {
               ...current, match_status: pendingReview ? "pending_review" : current.match_status,
               customer: current.customer ? { ...current.customer, name: fullName } : current.customer,
             } : current)}/>}

        </div>
      </div>}
    </div>
  </div>;
}
