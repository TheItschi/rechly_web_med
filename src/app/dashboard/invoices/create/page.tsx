"use client";
import { InvoiceIdentifierEditor } from "@/components/dashboard/EInvoiceFields";
import { type EInvoiceData, parseEInvoiceData, parseGTIN } from "@/lib/eRechnung/identifiers";
import { defaultVatRate } from "@/lib/vatDefaults";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
    Card,
    Form,
    Input,
    Button,
    Space,
    message,
    Typography,
    Divider,
    Select,
    Table,
    Tooltip,
    DatePicker,
    Steps,
    Result,
    Modal,
    Tag,
    Checkbox,
    Radio,
    Popconfirm,
} from "antd";
import {
    PlusOutlined,
    DeleteOutlined,
    ArrowLeftOutlined,
    ArrowRightOutlined,
    CheckOutlined,
    FileTextOutlined,
    RobotOutlined,
    MedicineBoxOutlined,
    ReloadOutlined,
    SaveOutlined,
    CopyOutlined,
} from "@ant-design/icons";
import { createInvoiceTemplate, deleteInvoiceTemplate, getAllInvoiceTemplates } from "@/lib/invoiceTemplateService";
import type { InvoiceTemplate, InvoiceTemplateItem } from "@/lib/invoiceTemplates";
import DecimalInput from "@/components/DecimalInput";
import dayjs from "dayjs";
import { getAllClients } from "@/lib/clientService";
import { getAllProducts } from "@/lib/productService";
import { createInvoice, getInvoiceById, getNextInvoiceNumber, updateDraftInvoice } from "@/lib/invoiceService";
import { getCompanyInfo } from "@/lib/companyService";
import { runInvoiceAssistant, parseInvoiceDraftWithAI } from "@/lib/aiService";
import { useAiEnabled } from "@/lib/useAiEnabled";
import {
    formatCurrency,
    calculateInvoiceTotals,
    type InvoiceTotals,
} from "@/lib/currencyUtils";
import { useLanguage } from "@/contexts/LanguageContext";
import { GoaeLineEditor, goaeCatalogOptions, goaeStateForNumber, type GoaeLineState } from "@/components/medical/GoaeLineEditor";
import { GoaeCheckPanel } from "@/components/medical/GoaeCheckPanel";
import { DiagnosisPicker } from "@/components/medical/DiagnosisPicker";
import { checkGoaeLines, findGoaeEntry, formatFactor, goaeLinePrice, type GoaeHistoryEntry } from "@/lib/goae";
import type { DiagnosisDisplay, InvoiceDiagnosis } from "@/lib/icd10";
import { activateGoaeCatalog, getGoaeHistory } from "@/lib/medicalService";
import type {
    Client,
    Product,
    InvoiceFormData,
    InvoiceItemFormData,
    UserCompany,
    InvoiceWithDetails,
} from "@/types";
import { clearInvoiceDraft, hasDraftContent, loadInvoiceDraft, saveInvoiceDraft } from "@/lib/invoiceDraftBackup";

const { Title, Text } = Typography;

interface LineItem {
    gtin?: string;
    /** Set for GOÄ lines; price is derived from Einfachsatz × Faktor */
    goae?: GoaeLineState;
    /** Catalogue text last filled in automatically; while the description still equals it, a number change replaces it */
    goaeAutoText?: string;
    key: string;
    description: string;
    service_summary?: string;
    quantity: number;
    unit_of_measure: string;
    price: number;
    tax_rate_percent: number;
    discount_percent: number;
}

export default function InvoiceCreatePage() {
    const router = useRouter();
    const { t } = useLanguage();
    const aiEnabled = useAiEnabled();
    // Also mounted at /dashboard/invoices/[id]/edit to edit a draft.
    const params = useParams();
    const editId = typeof params?.id === "string" ? params.id : undefined;

    const [currentStep, setCurrentStep] = useState(0);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const [clients, setClients] = useState<Client[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [eInvoice, setEInvoice] = useState<EInvoiceData | undefined>();
    const [company, setCompany] = useState<UserCompany | null>(null);

    const [selectedClient, setSelectedClient] = useState<Client | null>(null);
    const [lineItems, setLineItems] = useState<LineItem[]>([]);
    const [invoiceDate, setInvoiceDate] = useState(dayjs());
    const [dueDate, setDueDate] = useState(dayjs().add(14, "day"));
    const [invoiceNumber, setInvoiceNumber] = useState("");
    // Rechnungsvorlagen
    const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
    const [templateApplyOpen, setTemplateApplyOpen] = useState(false);
    const [templateSaveOpen, setTemplateSaveOpen] = useState(false);
    const [selectedTemplateId, setSelectedTemplateId] = useState<string | undefined>();
    const [templateServiceDate, setTemplateServiceDate] = useState(dayjs());
    const [templateName, setTemplateName] = useState("");
    const [templateWithPatient, setTemplateWithPatient] = useState(false);
    const [templateWithDiagnoses, setTemplateWithDiagnoses] = useState(false);
    const [templateSaving, setTemplateSaving] = useState(false);
    // false while the number is the server's preview of the next sequential number
    const [numberTouched, setNumberTouched] = useState(false);
    const [notes, setNotes] = useState("");
    const [paymentTerms, setPaymentTerms] = useState("");
    const [generatingNotes, setGeneratingNotes] = useState(false);
    const [generatingPaymentTerms, setGeneratingPaymentTerms] = useState(false);
    const [generatingLineItemKey, setGeneratingLineItemKey] = useState<
        string | null
    >(null);
    const [aiPrompt, setAiPrompt] = useState("");
    const [parsingPrompt, setParsingPrompt] = useState(false);

    const [createdInvoiceId, setCreatedInvoiceId] = useState<string | null>(
        null,
    );

    // Privatliquidation: diagnoses (ICD-10-GM) and GOÄ history of the patient
    const [diagnoses, setDiagnoses] = useState<InvoiceDiagnosis[]>([]);
    /** Einleitungstext between diagnoses and positions (default from Praxis settings) */
    const [introText, setIntroText] = useState("");
    const [diagnosisDisplay, setDiagnosisDisplay] = useState<DiagnosisDisplay>("both");
    const [goaeHistory, setGoaeHistory] = useState<GoaeHistoryEntry[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    // Bumped once an uploaded GOÄ catalogue is active, so options and checks recompute.
    const [goaeCatalogVersion, setGoaeCatalogVersion] = useState(0);
    /** Draft backup of a new invoice: only written once a stored backup was restored or declined. */
    const [backupReady, setBackupReady] = useState(false);

    useEffect(() => {
        activateGoaeCatalog()
            .then(() => setGoaeCatalogVersion((v) => v + 1))
            .catch(() => undefined);
    }, []);

    useEffect(() => {
        if (!selectedClient?.id) {
            setGoaeHistory([]);
            return;
        }
        let cancelled = false;
        setLoadingHistory(true);
        // When editing, the draft's own (old) lines must not count as history.
        getGoaeHistory(selectedClient.id, editId)
            .then((h) => !cancelled && setGoaeHistory(h))
            .catch(() => !cancelled && setGoaeHistory([]))
            .finally(() => !cancelled && setLoadingHistory(false));
        return () => {
            cancelled = true;
        };
    }, [selectedClient?.id, editId]);

    useEffect(() => {
        loadData();
        if (!editId) void generateInvoiceNumber();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
    }, []);

    /** A new invoice left unsaved in this tab (reload, closed by mistake) is offered back. */
    const offerDraftRestore = (clientsData: Client[]) => {
        const draft = loadInvoiceDraft();
        if (!draft) {
            setBackupReady(true);
            return;
        }
        const patient = clientsData.find((c) => c.id === draft.clientId);
        Modal.confirm({
            title: "Nicht gespeicherte Rechnung gefunden",
            content: `Zuletzt bearbeitet um ${dayjs(draft.savedAt).format("HH:mm")} Uhr${patient ? ` für ${patient.name}` : ""}, ${draft.lineItems.length} Position(en). Wiederherstellen?`,
            okText: "Wiederherstellen",
            cancelText: "Verwerfen",
            onOk: () => {
                setSelectedClient(patient ?? null);
                setLineItems(draft.lineItems as LineItem[]);
                if (draft.invoiceDate) setInvoiceDate(dayjs(draft.invoiceDate));
                if (draft.dueDate) setDueDate(dayjs(draft.dueDate));
                if (draft.numberTouched && draft.invoiceNumber) {
                    setInvoiceNumber(draft.invoiceNumber);
                    setNumberTouched(true);
                }
                setNotes(draft.notes ?? "");
                if (draft.paymentTerms !== undefined) setPaymentTerms(draft.paymentTerms);
                if (draft.introText !== undefined) setIntroText(draft.introText);
                setDiagnoses((draft.diagnoses as InvoiceDiagnosis[] | undefined) ?? []);
                if (draft.diagnosisDisplay) setDiagnosisDisplay(draft.diagnosisDisplay as DiagnosisDisplay);
                setCurrentStep(Math.min(Math.max(draft.step ?? 0, 0), 2));
                setBackupReady(true);
            },
            onCancel: () => {
                clearInvoiceDraft();
                setBackupReady(true);
            },
        });
    };

    // Keep the backup of a new invoice current (debounced).
    useEffect(() => {
        if (editId || !backupReady || createdInvoiceId) return;
        const timer = setTimeout(() => {
            saveInvoiceDraft({
                clientId: selectedClient?.id,
                lineItems,
                invoiceDate: invoiceDate.format("YYYY-MM-DD"),
                dueDate: dueDate.format("YYYY-MM-DD"),
                invoiceNumber,
                numberTouched,
                notes,
                paymentTerms,
                introText,
                diagnoses,
                diagnosisDisplay,
                step: currentStep,
            });
        }, 400);
        return () => clearTimeout(timer);
    }, [editId, backupReady, createdInvoiceId, selectedClient?.id, lineItems, invoiceDate, dueDate, invoiceNumber, numberTouched, notes, paymentTerms, introText, diagnoses, diagnosisDisplay, currentStep]);

    // Ask before leaving the page with unsaved input (reload, closing the tab).
    const unsaved = !createdInvoiceId && (editId ? false : hasDraftContent({ clientId: selectedClient?.id, lineItems }));
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [unsaved]);

    const loadData = async () => {
        try {
            setLoading(true);
            const [clientsData, productsData, companyData, templatesData] = await Promise.all([
                getAllClients(),
                getAllProducts(),
                getCompanyInfo(),
                getAllInvoiceTemplates().catch(() => [] as InvoiceTemplate[]),
            ]);
            setClients(clientsData);
            setProducts(productsData);
            setCompany(companyData);
            setTemplates(templatesData);
            setPaymentTerms(companyData?.payment_terms_default || "");
            setIntroText(companyData?.invoice_intro_text || "");
            if (editId) {
                await loadDraft(clientsData);
            } else {
                const duplicateId = new URLSearchParams(window.location.search).get("duplicate");
                if (duplicateId) {
                    await loadDuplicate(clientsData, duplicateId);
                    setBackupReady(true);
                } else {
                    offerDraftRestore(clientsData);
                }
            }
        } catch (error) {
            console.error("Error loading data:", error);
            message.error(t("invoiceCreate.loadError"));
        } finally {
            setLoading(false);
        }
    };

    /** Prefill the wizard from an existing draft. */
    const loadDraft = async (clientsData: Client[]) => {
        const invoice = await getInvoiceById(editId!);
        if (!invoice) throw new Error("Rechnung nicht gefunden");
        if (invoice.status !== "draft") {
            message.warning("Nur Entwürfe können bearbeitet werden – für versendete Rechnungen bitte eine Korrektur erstellen.");
            router.replace(`/dashboard/invoices/${editId}`);
            return;
        }
        setSelectedClient(clientsData.find((c) => c.id === invoice.client_id) ?? null);
        setInvoiceNumber(invoice.invoice_number);
        setNumberTouched(true);
        setInvoiceDate(dayjs(invoice.issue_date));
        if (invoice.due_date) setDueDate(dayjs(invoice.due_date));
        setNotes(invoice.notes || "");
        setPaymentTerms(invoice.payment_terms || "");
        if (invoice.e_invoice) setEInvoice(invoice.e_invoice);
        setDiagnoses(invoice.medical?.diagnoses ?? []);
        setIntroText(invoice.medical?.intro_text ?? "");
        setDiagnosisDisplay(invoice.medical?.diagnosis_display ?? "both");
        setLineItems(lineItemsFromInvoice(invoice));
    };

    /** Line items of an existing invoice; GOÄ service dates can be replaced (duplicate). */
    const lineItemsFromInvoice = (invoice: InvoiceWithDetails, serviceDate?: string): LineItem[] =>
        (invoice.items ?? []).map((item, index) => ({
            key: `${item.id ?? "item"}-${index}-${Date.now()}`,
            description: item.description,
            service_summary: "",
            quantity: item.quantity,
            unit_of_measure: item.unit_of_measure || t("invoiceCreate.unitPiece"),
            price: item.price,
            tax_rate_percent: item.tax_rate_percent,
            discount_percent: item.discount_percent || 0,
            gtin: item.gtin,
            ...(item.goae
                ? {
                      goae: {
                          number: item.goae.number,
                          factor: item.goae.factor,
                          serviceDate: serviceDate ?? item.goae.service_date,
                          justification: item.goae.justification,
                          feeType: item.goae.fee_type,
                          baseFee: findGoaeEntry(item.goae.number) ? undefined : item.goae.base_fee,
                          feeAgreement: item.goae.fee_agreement,
                      },
                  }
                : {}),
        }));

    /** Duplicate: new draft with the same patient, positions and diagnoses, dated today. */
    const loadDuplicate = async (clientsData: Client[], sourceId: string) => {
        const source = await getInvoiceById(sourceId);
        if (!source) {
            message.error("Rechnung zum Duplizieren nicht gefunden");
            return;
        }
        setSelectedClient(clientsData.find((c) => c.id === source.client_id) ?? null);
        setNotes(source.notes || "");
        if (source.payment_terms) setPaymentTerms(source.payment_terms);
        setDiagnoses(source.medical?.diagnoses ?? []);
        setIntroText(source.medical?.intro_text ?? "");
        setDiagnosisDisplay(source.medical?.diagnosis_display ?? "both");
        setLineItems(lineItemsFromInvoice(source, dayjs().format("YYYY-MM-DD")));
        message.info(`Rechnung ${source.invoice_number} dupliziert – Leistungsdatum auf heute gesetzt, bitte prüfen.`);
    };

    /** Preview of the next sequential number (assigned for real on save). */
    const generateInvoiceNumber = async () => {
        const next = await getNextInvoiceNumber();
        setInvoiceNumber(next?.number ?? "");
        setNumberTouched(false);
    };

    const addLineItem = () => {
        const newItem: LineItem = {
            key: Date.now().toString(),
            description: "",
            service_summary: "",
            quantity: 1,
            unit_of_measure: t("invoiceCreate.unitPiece"),
            price: 0,
            tax_rate_percent: defaultVatRate(company?.is_small_business),
            discount_percent: 0,
        };
        setLineItems([...lineItems, newItem]);
    };

    const updateLineItem = (
        key: string,
        field: keyof LineItem,
        value: unknown,
    ) => {
        setLineItems(
            lineItems.map((item) => {
                if (item.key === key) {
                    return { ...item, [field]: value };
                }
                return item;
            }),
        );
    };

    const removeLineItem = (key: string) => {
        setLineItems(lineItems.filter((item) => item.key !== key));
    };

    const goaePrice = (g: GoaeLineState) => goaeLinePrice(g.number, g.factor, g.baseFee);

    /** Append the positions of a template; GOÄ lines get the chosen Leistungsdatum. */
    const applyTemplate = (template: InvoiceTemplate, serviceDate: string) => {
        const { payload } = template;
        const items: LineItem[] = payload.items.map((item: InvoiceTemplateItem, index) => {
            const base: LineItem = {
                key: `tpl-${Date.now()}-${index}`,
                description: item.description,
                service_summary: "",
                quantity: item.quantity,
                unit_of_measure: item.unitOfMeasure || t("invoiceCreate.unitPiece"),
                price: item.price,
                tax_rate_percent: item.taxRatePercent,
                discount_percent: item.discount,
            };
            if (!item.goae) return base;
            const known = findGoaeEntry(item.goae.number);
            const goae: GoaeLineState = {
                number: item.goae.number,
                factor: item.goae.factor,
                feeType: known?.feeType ?? item.goae.feeType,
                serviceDate,
                justification: item.goae.justification,
                baseFee: known ? undefined : item.goae.baseFee,
                feeAgreement: item.goae.feeAgreement,
            };
            // Amount always from the current catalogue
            return { ...base, goae, price: goaePrice(goae) };
        });
        setLineItems((current) => [...current, ...items]);
        if (payload.clientId && !selectedClient) {
            const client = clients.find((c) => c.id === payload.clientId);
            if (client) setSelectedClient(client);
        }
        if (payload.notes && !notes) setNotes(payload.notes);
        if (payload.introText) setIntroText(payload.introText);
        if (payload.paymentTerms) setPaymentTerms(payload.paymentTerms);
        if (payload.diagnoses?.length) {
            const add = payload.diagnoses;
            setDiagnoses((current) => [...current, ...add.filter((d) => !current.some((c) => c.code && c.code === d.code))]);
            if (payload.diagnosisDisplay) setDiagnosisDisplay(payload.diagnosisDisplay);
        }
        message.success(`Vorlage „${template.name}“ übernommen (${items.length} Positionen)`);
        if (currentStep === 0 && (selectedClient || payload.clientId)) setCurrentStep(1);
    };

    const openTemplateApply = () => {
        setSelectedTemplateId(templates[0]?.id);
        setTemplateServiceDate(dayjs());
        setTemplateApplyOpen(true);
    };

    const handleSaveTemplate = async () => {
        const name = templateName.trim();
        if (!name) {
            message.warning("Bitte einen Namen für die Vorlage eingeben");
            return;
        }
        setTemplateSaving(true);
        try {
            const template = await createInvoiceTemplate(name, {
                ...(templateWithPatient && selectedClient?.id ? { clientId: selectedClient.id } : {}),
                notes: notes || undefined,
                paymentTerms: paymentTerms || undefined,
                introText: introText.trim() || undefined,
                ...(templateWithDiagnoses && diagnoses.length ? { diagnoses, diagnosisDisplay } : {}),
                items: lineItems.map((item) => ({
                    description: item.description,
                    quantity: item.quantity,
                    unitOfMeasure: item.unit_of_measure,
                    price: item.price,
                    taxRatePercent: item.tax_rate_percent,
                    discount: item.discount_percent,
                    ...(item.goae
                        ? {
                              goae: {
                                  number: item.goae.number,
                                  factor: item.goae.factor,
                                  feeType: item.goae.feeType,
                                  ...(item.goae.baseFee !== undefined ? { baseFee: item.goae.baseFee } : {}),
                                  ...(item.goae.justification ? { justification: item.goae.justification } : {}),
                                  ...(item.goae.feeAgreement ? { feeAgreement: true } : {}),
                              },
                          }
                        : {}),
                })),
            });
            setTemplates((current) => [template, ...current]);
            setTemplateSaveOpen(false);
            setTemplateName("");
            message.success(`Vorlage „${template.name}“ gespeichert`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Vorlage konnte nicht gespeichert werden");
        } finally {
            setTemplateSaving(false);
        }
    };

    const handleDeleteTemplate = async (id: string) => {
        try {
            await deleteInvoiceTemplate(id);
            setTemplates((current) => current.filter((tpl) => tpl.id !== id));
            if (selectedTemplateId === id) setSelectedTemplateId(undefined);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "Vorlage konnte nicht gelöscht werden");
        }
    };

    const addGoaeLine = (number = "") => {
        const goae = goaeStateForNumber(number, dayjs().format("YYYY-MM-DD"));
        const entry = findGoaeEntry(number);
        setLineItems((items) => [
            ...items,
            {
                key: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                description: entry?.title ?? "",
                goaeAutoText: entry?.title ?? "",
                service_summary: "",
                quantity: 1,
                unit_of_measure: t("invoiceCreate.unitPiece"),
                price: goaePrice(goae),
                // Heilbehandlungen sind nach § 4 Nr. 14 UStG umsatzsteuerfrei.
                tax_rate_percent: 0,
                discount_percent: 0,
                goae,
            },
        ]);
    };

    const updateGoae = (key: string, next: GoaeLineState, catalogTitle?: string) => {
        setLineItems((items) =>
            items.map((item) => {
                if (item.key !== key) return item;
                // Replace the text only while it is untouched (empty or the last
                // auto-filled catalogue text); manual wording is kept.
                const previousAuto = item.goaeAutoText ?? (item.goae ? findGoaeEntry(item.goae.number)?.title : undefined) ?? "";
                const untouched = !item.description.trim() || item.description === previousAuto;
                if (!untouched || next.number === item.goae?.number) return { ...item, goae: next, price: goaePrice(next) };
                const autoText = catalogTitle ?? findGoaeEntry(next.number)?.title ?? "";
                return { ...item, goae: next, description: autoText, goaeAutoText: autoText, price: goaePrice(next) };
            }),
        );
    };

    const goaeFindings = useMemo(
        () => {
            const goaeLines = lineItems.filter((i) => i.goae);
            if (!goaeLines.length) return [];
            return checkGoaeLines(
                goaeLines.map((i) => ({
                    key: i.key,
                    number: i.goae!.number,
                    factor: i.goae!.factor,
                    quantity: i.quantity,
                    serviceDate: i.goae!.serviceDate,
                    justification: i.goae!.justification,
                    feeType: i.goae!.feeType,
                    feeAgreement: i.goae!.feeAgreement,
                })),
                { history: goaeHistory, invoiceDate: invoiceDate.format("YYYY-MM-DD"), diagnosisCount: diagnoses.length },
            );
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps -- catalogue version invalidates the global catalogue
        [lineItems, goaeHistory, invoiceDate, diagnoses.length, goaeCatalogVersion],
    );
    const goaeErrorKeys = useMemo(
        () => new Set(goaeFindings.filter((f) => f.severity === "error").flatMap((f) => f.lineKeys)),
        [goaeFindings],
    );
    const goaeErrorCount = goaeFindings.filter((f) => f.severity === "error").length;

    const addProductAsLineItem = (productId: string) => {
        const product = products.find((p) => p.id === productId);
        if (!product) return;

        const newItem: LineItem = {
            key: Date.now().toString(),
            description: product.name,
            service_summary: product.description || product.name,
            quantity: 1,
            unit_of_measure: product.unit_of_measure || t("invoiceCreate.unitPiece"),
            price: product.price,
            tax_rate_percent: defaultVatRate(company?.is_small_business, product.tax_rate_percent),
            discount_percent: 0,
        };
        setLineItems([...lineItems, newItem]);
    };

    const totals: InvoiceTotals = calculateInvoiceTotals(
        lineItems.map((item) => ({
            quantity: item.quantity,
            price: item.price,
            tax_rate_percent: item.tax_rate_percent,
            discount_percent: item.discount_percent,
        })),
    );

    const handleCreateInvoice = async () => {
        if (goaeErrorCount > 0) {
            const proceed = await new Promise<boolean>((resolve) =>
                Modal.confirm({
                    title: "GOÄ-Prüfung meldet Fehler",
                    content: `${goaeErrorCount} Regelverstöße gefunden (siehe Schritt „Positionen“). Rechnung trotzdem als Entwurf ${editId ? "speichern" : "anlegen"}?`,
                    okText: editId ? "Trotzdem speichern" : "Trotzdem anlegen",
                    cancelText: "Zurück",
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                }),
            );
            if (!proceed) return;
        }
        return submitInvoice();
    };

    const submitInvoice = async () => {
        if (!selectedClient || !selectedClient.id) {
            message.error(t("invoiceCreate.selectClientError"));
            return;
        }
        if (lineItems.length === 0) {
            message.error(t("invoiceCreate.addItemsError"));
            return;
        }

        setSaving(true);
        try {
            const items: InvoiceItemFormData[] = lineItems.map((item) => ({
                gtin: parseGTIN(item.gtin),
                ...(item.goae
                    ? {
                          goae: {
                              number: item.goae.number,
                              factor: item.goae.factor,
                              base_fee: item.goae.baseFee ?? 0,
                              fee_type: item.goae.feeType,
                              service_date: item.goae.serviceDate,
                              justification: item.goae.justification?.trim() || undefined,
                              fee_agreement: item.goae.feeAgreement || undefined,
                          },
                      }
                    : {}),
                description: item.description,
                quantity: item.quantity,
                unit_of_measure: item.unit_of_measure,
                price: item.price,
                tax_rate_percent: item.tax_rate_percent,
                discount_percent: item.discount_percent,
            }));

            const invoiceData: InvoiceFormData = {
                client_id: selectedClient.id,
                e_invoice: eInvoice === undefined ? undefined : {
                    ...parseEInvoiceData(eInvoice),
                    // An explicitly cleared buyer ID must not reapply the customer default.
                    ...(Object.hasOwn(eInvoice, "buyer_identifier") ? { buyer_identifier: eInvoice.buyer_identifier || { value: "" } } : {}),
                },
                // An untouched preview is sent empty so the server allocates the number atomically.
                invoice_number: editId || numberTouched ? invoiceNumber.trim() : "",
                issue_date: invoiceDate.format("YYYY-MM-DD"),
                due_date: dueDate.format("YYYY-MM-DD"),
                notes: notes || undefined,
                payment_terms: paymentTerms || undefined,
                medical: diagnoses.length || introText.trim()
                    ? { diagnoses, diagnosis_display: diagnosisDisplay, ...(introText.trim() ? { intro_text: introText.trim() } : {}) }
                    : undefined,
                items,
            };

            if (editId) {
                await updateDraftInvoice(editId, invoiceData);
                message.success("Entwurf gespeichert");
                router.push(`/dashboard/invoices/${editId}`);
                return;
            }

            const created = await createInvoice(invoiceData);
            if (created.invoiceNumber) setInvoiceNumber(created.invoiceNumber);

            setCreatedInvoiceId(created.id);
            clearInvoiceDraft();
            setCurrentStep(3);
            message.success(t("invoiceCreate.created"));
        } catch (error) {
            console.error("Error creating invoice:", error);
            const errorMsg = error instanceof Error ? error.message : t("invoiceCreate.createError");
            message.error(errorMsg);
        } finally {
            setSaving(false);
        }
    };

    const buildAssistantPayload = () => ({
        companyName: company?.name,
        clientName: selectedClient?.name,
        clientEmail: selectedClient?.email,
        invoiceNumber,
        issueDate: invoiceDate.format("YYYY-MM-DD"),
        dueDate: dueDate.format("YYYY-MM-DD"),
        totalGross: totals.totalGross,
        currency: "EUR",
        notes: notes || undefined,
        paymentTerms: paymentTerms || undefined,
        lineItems: lineItems.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unit_of_measure: item.unit_of_measure,
            price: item.price,
        })),
    });

    const handleGenerateNotes = async () => {
        if (!selectedClient) {
            message.warning(t("invoiceCreate.selectClientFirst"));
            return;
        }

        setGeneratingNotes(true);
        try {
            const result = await runInvoiceAssistant({
                action: "invoice_note",
                ...buildAssistantPayload(),
            });
            setNotes(result.content);
            message.success(t("invoiceCreate.notesAiCreated"));
        } catch (error) {
            console.error("Error generating invoice notes:", error);
            message.error(
                error instanceof Error
                    ? error.message
                    : t("invoiceCreate.notesAiError"),
            );
        } finally {
            setGeneratingNotes(false);
        }
    };

    const handleGeneratePaymentTerms = async () => {
        if (!selectedClient) {
            message.warning(t("invoiceCreate.selectClientFirst"));
            return;
        }

        setGeneratingPaymentTerms(true);
        try {
            const result = await runInvoiceAssistant({
                action: "payment_terms",
                ...buildAssistantPayload(),
            });
            setPaymentTerms(result.content);
            message.success(t("invoiceCreate.paymentTermsAiCreated"));
        } catch (error) {
            console.error("Error generating payment terms:", error);
            message.error(
                error instanceof Error
                    ? error.message
                    : t("invoiceCreate.paymentTermsAiError"),
            );
        } finally {
            setGeneratingPaymentTerms(false);
        }
    };

    const handleGenerateLineItemDescription = async (item: LineItem) => {
        const serviceSummary =
            item.service_summary?.trim() || item.description.trim();
        if (!serviceSummary) {
            message.warning(
                t("invoiceCreate.serviceSummaryHint"),
            );
            return;
        }

        setGeneratingLineItemKey(item.key);
        try {
            const result = await runInvoiceAssistant({
                action: "line_item_description",
                ...buildAssistantPayload(),
                serviceSummary,
            });
            updateLineItem(item.key, "description", result.content);
            if (!item.service_summary?.trim()) {
                updateLineItem(item.key, "service_summary", serviceSummary);
            }
            message.success(t("invoiceCreate.lineItemAiCreated"));
        } catch (error) {
            console.error("Error generating line item description:", error);
            message.error(
                error instanceof Error
                    ? error.message
                    : t("invoiceCreate.lineItemAiError"),
            );
        } finally {
            setGeneratingLineItemKey(null);
        }
    };

    const handleAiQuickFill = async () => {
        if (!aiPrompt.trim()) {
            message.warning(t("invoiceCreate.aiQuickPlaceholder"));
            return;
        }

        setParsingPrompt(true);
        try {
            const result = await parseInvoiceDraftWithAI({
                promptText: aiPrompt,
                isSmallBusiness: company?.is_small_business,
                availableClients: clients.map((c) => ({
                    id: c.id || "",
                    name: c.name,
                })),
            });

            const parsed = result.parsed;
            if (parsed.client_id) {
                const found = clients.find((c) => c.id === parsed.client_id);
                if (found) {
                    if (found.id !== selectedClient?.id) setEInvoice(undefined);
                    setSelectedClient(found);
                }
            } else if (parsed.client_name) {
                const found = clients.find(
                    (c) =>
                        c.name.toLowerCase() ===
                        parsed.client_name?.toLowerCase(),
                );
                if (found) {
                    if (found.id !== selectedClient?.id) setEInvoice(undefined);
                    setSelectedClient(found);
                }
            }

            if (parsed.items && parsed.items.length > 0) {
                const newItems: LineItem[] = parsed.items.map((it, idx) => ({
                    key: `${Date.now()}-${idx}`,
                    description: it.description,
                    service_summary: it.description,
                    quantity: it.quantity,
                    unit_of_measure:
                        it.unit_of_measure || t("invoiceCreate.unitPiece"),
                    price: it.price,
                    tax_rate_percent: company?.is_small_business
                        ? 0
                        : it.tax_rate_percent,
                    discount_percent: 0,
                }));
                setLineItems(newItems);
            }

            if (parsed.due_days) {
                setDueDate(dayjs().add(parsed.due_days, "day"));
            }

            if (parsed.payment_terms) {
                setPaymentTerms(parsed.payment_terms);
            }

            if (parsed.notes) {
                setNotes(parsed.notes);
            }

            message.success(t("invoiceCreate.aiQuickSuccess"));
            if (parsed.client_id || parsed.client_name) {
                setCurrentStep(1);
            }
        } catch (error) {
            console.error("AI Quick Fill error:", error);
            message.error(
                error instanceof Error
                    ? error.message
                    : t("invoiceCreate.aiQuickError"),
            );
        } finally {
            setParsingPrompt(false);
        }
    };

    const columns = [
        {
            title: t("invoiceCreate.description"),
            dataIndex: "description",
            key: "description",
            render: (_: unknown, record: LineItem) => (
                <Space direction="vertical" style={{ width: "100%" }} size={8}>
                    {record.goae && (
                        <GoaeLineEditor
                            value={record.goae}
                            hasError={goaeErrorKeys.has(record.key)}
                            onChange={(next, title) => updateGoae(record.key, next, title)}
                        />
                    )}
                    <Input.TextArea
                        value={record.description}
                        onChange={(e) =>
                            updateLineItem(
                                record.key,
                                "description",
                                e.target.value,
                            )
                        }
                        placeholder={t("invoiceCreate.descriptionPlaceholder")}
                        rows={2}
                    />
                    <details><summary style={{ cursor: "pointer" }}>{t("einvoice.gtin")}</summary><Input aria-label={t("einvoice.gtin")} maxLength={14} value={record.gtin || ""} onChange={e => updateLineItem(record.key, "gtin", e.target.value)} placeholder={t("einvoice.gtinHelp")} /></details>
                    <Space.Compact style={{ width: "100%" }}>
                        <Input
                            value={record.service_summary}
                            onChange={(e) =>
                                updateLineItem(
                                    record.key,
                                    "service_summary",
                                    e.target.value,
                                )
                            }
                            placeholder={t("invoiceCreate.serviceSummaryPlaceholder")}
                        />
                        {aiEnabled && <Button
                            icon={<RobotOutlined />}
                            loading={generatingLineItemKey === record.key}
                            onClick={() =>
                                void handleGenerateLineItemDescription(record)
                            }
                        >
                            {t("invoiceCreate.ai")}
                        </Button>}
                    </Space.Compact>
                </Space>
            ),
        },
        {
            title: t("invoiceCreate.quantity"),
            dataIndex: "quantity",
            key: "quantity",
            width: 100,
            render: (_: unknown, record: LineItem) => (
                <DecimalInput
                    value={record.quantity}
                    min={0}
                    onChange={(val) =>
                        updateLineItem(record.key, "quantity", val || 0)
                    }
                    style={{ width: "100%" }}
                />
            ),
        },
        {
            title: t("invoiceDetail.unit"),
            dataIndex: "unit_of_measure",
            key: "unit_of_measure",
            width: 100,
            render: (_: unknown, record: LineItem) => (
                <Select
                    value={record.unit_of_measure}
                    onChange={(val) =>
                        updateLineItem(record.key, "unit_of_measure", val)
                    }
                    style={{ width: "100%" }}
                    options={[
                        { value: t("invoiceCreate.unitPiece"), label: t("invoiceCreate.unitPiece") },
                        { value: t("invoiceCreate.unitHour"), label: t("invoiceCreate.unitHour") },
                        { value: t("invoiceCreate.unitDay"), label: t("invoiceCreate.unitDay") },
                        { value: t("invoiceCreate.unitMonth"), label: t("invoiceCreate.unitMonth") },
                        { value: t("invoiceCreate.unitFlatRate"), label: t("invoiceCreate.unitFlatRate") },
                        { value: "m²", label: "m²" },
                        { value: "kg", label: "kg" },
                    ]}
                />
            ),
        },
        {
            title: t("invoiceCreate.unitPrice"),
            dataIndex: "price",
            key: "price",
            width: 120,
            render: (_: unknown, record: LineItem) => record.goae ? (
                <Space direction="vertical" size={0}>
                    <Text strong>{formatCurrency(record.price)}</Text>
                    <Text type="secondary" style={{ fontSize: 11 }}>{formatFactor(record.goae.factor)}-fach</Text>
                </Space>
            ) : (
                <Space.Compact style={{ width: "100%" }}>
                    <DecimalInput
                        value={record.price}
                        min={0}
                        step={0.01}
                        precision={2}
                        onChange={(val) =>
                            updateLineItem(record.key, "price", val || 0)
                        }
                        style={{ width: "100%" }}
                    />
                    <Button disabled style={{ pointerEvents: "none" }}>
                        €
                    </Button>
                </Space.Compact>
            ),
        },
        {
            title: t("invoiceCreate.vat"),
            dataIndex: "tax_rate_percent",
            key: "tax_rate_percent",
            width: 100,
            render: (_: unknown, record: LineItem) => (
                <Select
                    value={record.tax_rate_percent}
                    onChange={(val) =>
                        updateLineItem(record.key, "tax_rate_percent", val)
                    }
                    style={{ width: "100%" }}
                    options={[
                        { value: 0, label: "0%" },
                        { value: 7, label: "7%" },
                        { value: 19, label: "19%" },
                    ]}
                />
            ),
        },
        {
            title: t("invoiceCreate.lineTotal"),
            key: "line_total",
            width: 100,
            render: (_: unknown, record: LineItem) => {
                const lineTotal = record.quantity * record.price;
                return <Text strong>{formatCurrency(lineTotal)}</Text>;
            },
        },
        {
            title: "",
            key: "actions",
            width: 50,
            render: (_: unknown, record: LineItem) => (
                <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => removeLineItem(record.key)}
                />
            ),
        },
    ];

    const renderStepContent = () => {
        switch (currentStep) {
            case 0:
                return (
                    <Card title={t("invoiceCreate.selectClientCard")}>
                        <Select
                            showSearch
                            style={{ width: "100%" }}
                            placeholder={t("invoiceCreate.clientSearch")}
                            optionFilterProp="label"
                            value={selectedClient?.id}
                            onChange={(value) => {
                                const client = clients.find(
                                    (c) => c.id === value,
                                );
                                setSelectedClient(client || null);
                                setEInvoice(undefined);
                            }}
                            options={clients.map((c) => ({
                                value: c.id,
                                label: `${c.name} ${
                                    c.contact_person
                                        ? `(${c.contact_person})`
                                        : ""
                                }`,
                            }))}
                            size="large"
                        />
                        {selectedClient && <InvoiceIdentifierEditor key={selectedClient.id} initial={selectedClient.e_invoice} value={eInvoice} onChange={setEInvoice} />}
                        {selectedClient && (
                            <Card size="small" style={{ marginTop: 16 }}>
                                <Title level={5}>{selectedClient.name}</Title>
                                {selectedClient.contact_person && (
                                    <Text>{selectedClient.contact_person}</Text>
                                )}
                                <br />
                                <Text type="secondary">
                                    {selectedClient.address_line1}
                                    <br />
                                    {selectedClient.postal_code}{" "}
                                    {selectedClient.city}
                                </Text>
                                <br />
                                <Text type="secondary">
                                    {selectedClient.email}
                                </Text>
                            </Card>
                        )}
                    </Card>
                );

            case 1:
                return (
                    <Card title={t("invoiceCreate.addPositions")}>
                        <Card
                            size="small"
                            title={<Space><MedicineBoxOutlined /> Diagnosen (ICD-10-GM)</Space>}
                            style={{ marginBottom: 16 }}
                        >
                            <DiagnosisPicker
                                diagnoses={diagnoses}
                                display={diagnosisDisplay}
                                onChange={setDiagnoses}
                                onDisplayChange={setDiagnosisDisplay}
                            />
                        </Card>
                        <Card size="small" title="Einleitungstext" style={{ marginBottom: 16 }}>
                            <Input.TextArea
                                aria-label="Einleitungstext"
                                value={introText}
                                onChange={(e) => setIntroText(e.target.value)}
                                rows={2}
                                maxLength={1000}
                                placeholder="z. B. Privatärztliche Liquidation gemäß GOÄ – steht im PDF zwischen Diagnose und Positionen (leer = kein Text)"
                            />
                        </Card>
                        <Space style={{ marginBottom: 16 }} wrap>
                            <Select
                                showSearch
                                style={{ width: 340 }}
                                placeholder="GOÄ-Ziffer hinzufügen …"
                                value={undefined}
                                onChange={(n: string) => addGoaeLine(n)}
                                optionFilterProp="label"
                                options={goaeCatalogOptions()}
                                key={goaeCatalogVersion}
                                popupMatchSelectWidth={520}
                            />
                            <Button icon={<PlusOutlined />} onClick={() => addGoaeLine()}>
                                Freie GOÄ-Ziffer
                            </Button>
                            <Select
                                style={{ width: 300 }}
                                placeholder={t("invoiceCreate.addProduct")}
                                onChange={addProductAsLineItem}
                                value={undefined}
                                options={products.map((p) => ({
                                    value: p.id,
                                    label: `${p.name} - ${formatCurrency(
                                        p.price,
                                    )}`,
                                }))}
                            />
                            <Button
                                icon={<PlusOutlined />}
                                onClick={addLineItem}
                            >
                                {t("invoiceCreate.freePosition")}
                            </Button>
                        </Space>

                        {lineItems.some((i) => i.goae) && (
                            <div style={{ marginBottom: 16 }}>
                                <GoaeCheckPanel findings={goaeFindings} loadingHistory={loadingHistory} />
                            </div>
                        )}

                        <Table
                            columns={columns}
                            dataSource={lineItems}
                            pagination={false}
                            rowKey="key"
                            locale={{ emptyText: t("invoiceDetail.noPositions") }}
                        />

                        <Divider />

                        <div style={{ textAlign: "right" }}>
                            <Space direction="vertical" align="end">
                                <Text>
                                    {t("invoiceCreate.subtotal")}:{" "}
                                    <Text strong>
                                        {formatCurrency(
                                            totals.netAfterDiscount,
                                        )}
                                    </Text>
                                </Text>
                                <Text>
                                    {t("invoiceCreate.vat")}:{" "}
                                    <Text strong>
                                        {formatCurrency(totals.totalVAT)}
                                    </Text>
                                </Text>
                                <Title level={4} style={{ margin: 0 }}>
                                    {t("invoiceCreate.total")}: {formatCurrency(totals.totalGross)}
                                </Title>
                            </Space>
                        </div>
                    </Card>
                );

            case 2:
                return (
                    <Card title={t("invoiceCreate.invoiceDetails")}>
                        <Form layout="vertical">
                            <Space style={{ width: "100%" }}>
                                <Form.Item
                                    label={t("invoiceCreate.invoiceNumber")}
                                    style={{ flex: 1 }}
                                >
                                    <Space.Compact style={{ width: "100%" }}>
                                        <Input
                                            value={invoiceNumber}
                                            onChange={(e) => {
                                                setInvoiceNumber(e.target.value);
                                                setNumberTouched(true);
                                            }}
                                            placeholder={t("invoiceCreate.invoiceNumberPlaceholder")}
                                        />
                                        {!editId && (
                                            <Tooltip title={t("invoiceCreate.newNumberTooltip")}>
                                                <Button icon={<ReloadOutlined />} onClick={() => void generateInvoiceNumber()} />
                                            </Tooltip>
                                        )}
                                    </Space.Compact>
                                </Form.Item>
                            </Space>
                            {!editId && !numberTouched && (
                                <Text type="secondary" style={{ display: "block", marginTop: -12, marginBottom: 16, fontSize: 12 }}>
                                    {t("invoiceCreate.autoNumberHint")}
                                </Text>
                            )}

                            <Space style={{ width: "100%" }}>
                                <Form.Item
                                    label={t("invoiceCreate.invoiceDate")}
                                    style={{ flex: 1 }}
                                >
                                    <DatePicker
                                        value={invoiceDate}
                                        onChange={(date) =>
                                            date && setInvoiceDate(date)
                                        }
                                        format="DD.MM.YYYY"
                                        style={{ width: "100%" }}
                                    />
                                </Form.Item>

                                <Form.Item
                                    label={t("invoiceCreate.dueDate")}
                                    style={{ flex: 1 }}
                                >
                                    <DatePicker
                                        value={dueDate}
                                        onChange={(date) =>
                                            date && setDueDate(date)
                                        }
                                        format="DD.MM.YYYY"
                                        style={{ width: "100%" }}
                                    />
                                </Form.Item>
                            </Space>

                            <Form.Item label={t("invoiceCreate.notesLabel")}>
                                {aiEnabled && (
                                <Space style={{ marginBottom: 8 }}>
                                    <Button
                                        icon={<RobotOutlined />}
                                        loading={generatingNotes}
                                        onClick={handleGenerateNotes}
                                    >
                                        {t("invoiceCreate.generateWithAi")}
                                    </Button>
                                </Space>
                                )}
                                <Input.TextArea
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    rows={3}
                                    placeholder={t("invoiceCreate.notesPlaceholderLong")}
                                />
                            </Form.Item>

                            <Form.Item label={t("invoiceCreate.paymentTermsLabel")}>
                                <Space style={{ marginBottom: 8 }}>
                                    {aiEnabled && (
                                    <Button
                                        icon={<RobotOutlined />}
                                        loading={generatingPaymentTerms}
                                        onClick={handleGeneratePaymentTerms}
                                    >
                                        {t("invoiceCreate.generateWithAi")}
                                    </Button>
                                    )}
                                    {company?.payment_terms_default ? (
                                        <Button
                                            onClick={() =>
                                                setPaymentTerms(
                                                    company.payment_terms_default,
                                                )
                                            }
                                        >
                                            {t("invoiceCreate.restoreDefault")}
                                        </Button>
                                    ) : null}
                                </Space>
                                <Input.TextArea
                                    value={paymentTerms}
                                    onChange={(e) =>
                                        setPaymentTerms(e.target.value)
                                    }
                                    rows={3}
                                    placeholder={t("invoiceCreate.paymentTermsPlaceholderLong")}
                                />
                            </Form.Item>
                        </Form>

                        <Divider>{t("invoiceCreate.summary")}</Divider>

                        <Card size="small" style={{ background: "#f5f5f5" }}>
                            <Space
                                direction="vertical"
                                style={{ width: "100%" }}
                            >
                                <div>
                                    <Text type="secondary">{t("invoiceCreate.client")}</Text>
                                    <br />
                                    <Text strong>{selectedClient?.name}</Text>
                                </div>
                                {diagnoses.length > 0 && (
                                    <div>
                                        <Text type="secondary">Diagnosen</Text>
                                        <br />
                                        {diagnoses.map((d, i) => <Tag key={i}>{d.code || d.text}</Tag>)}
                                    </div>
                                )}
                                {goaeErrorCount > 0 && (
                                    <div>
                                        <Tag color="red">{goaeErrorCount} GOÄ-Prüffehler</Tag>
                                    </div>
                                )}
                                <div>
                                    <Text type="secondary">{t("invoiceCreate.positionsCount")}</Text>
                                    <br />
                                    <Text strong>{lineItems.length}</Text>
                                </div>
                                <div>
                                    <Text type="secondary">{t("invoiceCreate.totalAmount")}</Text>
                                    <br />
                                    <Title level={4} style={{ margin: 0 }}>
                                        {formatCurrency(totals.totalGross)}
                                    </Title>
                                </div>
                            </Space>
                        </Card>
                    </Card>
                );

            case 3:
                return (
                    <Result
                        status="success"
                        icon={<FileTextOutlined style={{ color: "#1976d2" }} />}
                        title={t("invoiceCreate.successTitle")}
                        subTitle={`${t("invoiceCreate.successSubtitle")} ${invoiceNumber}`}
                        extra={[
                            <Button
                                type="primary"
                                key="view"
                                onClick={() =>
                                    router.push(
                                        `/dashboard/invoices/${createdInvoiceId}`,
                                    )
                                }
                            >
                                {t("invoiceCreate.viewInvoiceBtn")}
                            </Button>,
                            <Button
                                key="pdf"
                                onClick={() =>
                                    router.push(
                                        `/dashboard/invoices/${createdInvoiceId}/pdf`,
                                    )
                                }
                            >
                                {t("invoiceCreate.createPdf")}
                            </Button>,
                            <Button
                                key="new"
                                onClick={() => window.location.reload()}
                            >
                                {t("invoiceCreate.newInvoice")}
                            </Button>,
                        ]}
                    />
                );

            default:
                return null;
        }
    };

    const canProceed = () => {
        switch (currentStep) {
            case 0:
                return !!selectedClient;
            case 1:
                return lineItems.length > 0;
            case 2:
                return true; // empty number = automatic sequential number
            default:
                return true;
        }
    };

    if (loading) {
        return <Card loading />;
    }

    return (
        <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
            <Space>
                <Button
                    icon={<ArrowLeftOutlined />}
                    onClick={() => router.push(editId ? `/dashboard/invoices/${editId}` : "/dashboard/invoices")}
                >
                    {t("invoiceCreate.backBtn")}
                </Button>
                <Title level={4} style={{ margin: 0 }}>
                    {editId ? `Entwurf ${invoiceNumber} bearbeiten` : t("invoiceCreate.newInvoiceTitle")}
                </Title>
            </Space>

            {/* Vorlagen gelten für die ganze Rechnung – daher auf jeder Seite des Assistenten */}
                <Space wrap>
                    <Tooltip title={templates.length ? "Positionen und Notizen einer gespeicherten Vorlage übernehmen" : "Noch keine Vorlage gespeichert"}>
                        <Button icon={<CopyOutlined />} disabled={templates.length === 0} onClick={openTemplateApply}>
                            Vorlage übernehmen{templates.length ? ` (${templates.length})` : ""}
                        </Button>
                    </Tooltip>
                    <Tooltip title={lineItems.length ? "Positionen, Notizen und Zahlungsbedingungen dieser Rechnung als Vorlage speichern" : "Erst Positionen erfassen"}>
                        <Button icon={<SaveOutlined />} disabled={lineItems.length === 0} onClick={() => setTemplateSaveOpen(true)}>
                            Als Vorlage speichern
                        </Button>
                    </Tooltip>
                </Space>
            </div>

            <Modal
                title="Vorlage übernehmen"
                open={templateApplyOpen}
                okText="Übernehmen"
                cancelText="Abbrechen"
                okButtonProps={{ disabled: !selectedTemplateId }}
                onCancel={() => setTemplateApplyOpen(false)}
                onOk={() => {
                    const template = templates.find((tpl) => tpl.id === selectedTemplateId);
                    if (template) applyTemplate(template, templateServiceDate.format("YYYY-MM-DD"));
                    setTemplateApplyOpen(false);
                }}
            >
                <Radio.Group
                    value={selectedTemplateId}
                    onChange={(e) => setSelectedTemplateId(e.target.value)}
                    style={{ width: "100%" }}
                >
                    <Space direction="vertical" style={{ width: "100%" }}>
                        {templates.map((tpl) => (
                            <div key={tpl.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                <Radio value={tpl.id}>
                                    {tpl.name}{" "}
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                        ({tpl.payload.items.map((i) => i.goae?.number ?? i.description).slice(0, 8).join(", ")}
                                        {tpl.payload.items.length > 8 ? " …" : ""})
                                    </Text>
                                </Radio>
                                <Popconfirm title="Vorlage löschen?" okText="Löschen" cancelText="Abbrechen" onConfirm={() => void handleDeleteTemplate(tpl.id)}>
                                    <Button type="text" danger size="small" icon={<DeleteOutlined />} aria-label={`Vorlage ${tpl.name} löschen`} />
                                </Popconfirm>
                            </div>
                        ))}
                    </Space>
                </Radio.Group>
                <Divider style={{ margin: "16px 0" }} />
                <Space wrap>
                    <Text>Leistungsdatum der GOÄ-Positionen:</Text>
                    <DatePicker
                        value={templateServiceDate}
                        format="DD.MM.YYYY"
                        allowClear={false}
                        onChange={(d) => d && setTemplateServiceDate(d)}
                    />
                </Space>
                <div style={{ marginTop: 8 }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                        Die Positionen werden an die vorhandenen angehängt; Beträge werden aus dem aktuellen GOÄ-Katalog berechnet.
                    </Text>
                </div>
            </Modal>

            <Modal
                title="Als Vorlage speichern"
                open={templateSaveOpen}
                okText="Speichern"
                cancelText="Abbrechen"
                confirmLoading={templateSaving}
                onCancel={() => setTemplateSaveOpen(false)}
                onOk={() => void handleSaveTemplate()}
            >
                <Space direction="vertical" style={{ width: "100%" }}>
                    <Input
                        autoFocus
                        placeholder="Name, z. B. Leichenschau nachts (101, 102, G, W4N)"
                        value={templateName}
                        maxLength={120}
                        onChange={(e) => setTemplateName(e.target.value)}
                        onPressEnter={() => void handleSaveTemplate()}
                    />
                    <Text type="secondary" style={{ fontSize: 12 }}>
                        Gespeichert werden {lineItems.length} Positionen inkl. GOÄ-Ziffer, Faktor und Begründung – ohne Leistungsdatum.
                    </Text>
                    <Checkbox
                        checked={templateWithPatient}
                        disabled={!selectedClient}
                        onChange={(e) => setTemplateWithPatient(e.target.checked)}
                    >
                        Patient mitspeichern{selectedClient ? ` (${selectedClient.name})` : ""}
                    </Checkbox>
                    <Checkbox
                        checked={templateWithDiagnoses}
                        disabled={diagnoses.length === 0}
                        onChange={(e) => setTemplateWithDiagnoses(e.target.checked)}
                    >
                        Diagnosen mitspeichern{diagnoses.length ? ` (${diagnoses.length})` : ""}
                    </Checkbox>
                </Space>
            </Modal>

            <Steps
                current={currentStep}
                style={{ marginBottom: 24 }}
                items={[
                    { title: t("invoiceCreate.stepClient") },
                    { title: t("invoiceCreate.stepPositions") },
                    { title: t("invoiceCreate.stepDetails") },
                    { title: t("invoiceCreate.stepDone") },
                ]}
            />

            {aiEnabled && currentStep < 2 && (
                <Card
                    size="small"
                    style={{
                        marginBottom: 20,
                        background:
                            "linear-gradient(135deg, rgba(230, 244, 255, 0.6) 0%, rgba(255, 255, 255, 0.9) 100%)",
                        border: "1px solid #91caff",
                        borderRadius: 10,
                    }}
                >
                    <Space
                        direction="vertical"
                        style={{ width: "100%" }}
                        size={8}
                    >
                        <div
                            style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                flexWrap: "wrap",
                                gap: 8,
                            }}
                        >
                            <Space align="center" size={6}>
                                <RobotOutlined
                                    style={{
                                        fontSize: 18,
                                        color: "#1677ff",
                                    }}
                                />
                                <Text strong style={{ fontSize: 14 }}>
                                    {t("invoiceCreate.aiQuickTitle")}
                                </Text>
                            </Space>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                                {t("invoiceCreate.aiQuickDesc")}
                            </Text>
                        </div>

                        <div
                            style={{
                                display: "flex",
                                gap: 8,
                                width: "100%",
                                alignItems: "center",
                            }}
                        >
                            <Input
                                value={aiPrompt}
                                onChange={(e) => setAiPrompt(e.target.value)}
                                onPressEnter={handleAiQuickFill}
                                placeholder={t(
                                    "invoiceCreate.aiQuickPlaceholder",
                                )}
                                allowClear
                                style={{ flex: 1 }}
                            />
                            <Button
                                type="primary"
                                icon={<RobotOutlined />}
                                loading={parsingPrompt}
                                onClick={handleAiQuickFill}
                            >
                                {t("invoiceCreate.aiQuickBtn")}
                            </Button>
                        </div>
                    </Space>
                </Card>
            )}

            {renderStepContent()}

            {currentStep < 3 && (
                <div style={{ marginTop: 24, textAlign: "right" }}>
                    <Space>
                        {currentStep > 0 && (
                            <Button
                                onClick={() => setCurrentStep(currentStep - 1)}
                            >
                                <ArrowLeftOutlined /> {t("invoiceCreate.backBtn")}
                            </Button>
                        )}
                        {currentStep < 2 && (
                            <Button
                                type="primary"
                                onClick={() => setCurrentStep(currentStep + 1)}
                                disabled={!canProceed()}
                            >
                                {t("invoiceCreate.nextBtn")} <ArrowRightOutlined />
                            </Button>
                        )}
                        {currentStep === 2 && lineItems.length > 0 && (
                            <Button icon={<SaveOutlined />} onClick={() => setTemplateSaveOpen(true)}>
                                Als Vorlage speichern
                            </Button>
                        )}
                        {currentStep === 2 && (
                            <Button
                                type="primary"
                                onClick={handleCreateInvoice}
                                loading={saving}
                                disabled={!canProceed()}
                            >
                                <CheckOutlined /> {editId ? "Änderungen speichern" : t("invoiceCreate.createBtn")}
                            </Button>
                        )}
                    </Space>
                </div>
            )}
        </div>
    );
}
