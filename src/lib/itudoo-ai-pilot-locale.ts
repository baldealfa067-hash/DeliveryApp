export const aiLanguages = { pt:"Português", fr:"Français", en:"English" } as const;
export type AiLanguage=keyof typeof aiLanguages;
export const toAiLanguage=(locale:string):AiLanguage=>locale.startsWith("fr")?"fr":locale.startsWith("en")?"en":"pt";
export const aiCopy = {
  composer:["Pergunta, escreve uma compra ou anexa uma foto","Pose une question, saisis un achat ou joins une photo","Ask a question, enter a purchase or attach a photo"],
  attach:["Anexar foto do recibo","Joindre une photo du reçu","Attach a receipt photo"],
  conversation:["Conversa","Conversation","Conversation"], review:["A rever","À vérifier","To review"],
  empty:["As prévias dos registos aparecem aqui antes de confirmares.","Vérifie tes écritures ici avant de les confirmer.","Review your entries here before confirming."],
  pending:["Por confirmar","À confirmer","Pending confirmation"],
  waitPhoto:["Anexa a foto aqui. Vou mostrar-te a prévia antes de registar.","Joins la photo ici. Je te montrerai un aperçu avant de l’enregistrer.","Attach the photo here. I’ll show you a preview before saving."],
  clarify:["Indica o período ou escreve o nome do fornecedor tal como aparece no painel.","Indique la période ou saisis le nom exact du fournisseur.","Enter the period or the supplier’s exact name."],
  photo:["Foto","Photo","Photo"], remove:["Retirar","Retirer","Remove"],
  photoDisclosure:["Ao enviar, a foto segue para a OpenAI para leitura.","À l’envoi, la photo est transmise à OpenAI pour être lue.","When sent, the photo goes to OpenAI for reading."],
  liveDisclosure:["A voz e os totais do dia são enviados à OpenAI nesta chamada.","Ta voix et les totaux du jour sont transmis à OpenAI pendant cet appel.","This call sends your voice and the day’s totals to OpenAI."],
  audioDisclosure:["O áudio só é enviado para transcrição quando tocas em «Enviar» ou «Transcrever».","L’audio est transcrit uniquement si tu cliques sur «Envoyer» ou «Transcrire».","Audio is sent for transcription only when you click “Send” or “Transcribe”."],
  record:["Gravar voz","Enregistrer","Record voice"], stop:["Parar gravação","Arrêter","Stop recording"],
  recording:["A gravar","Enregistrement","Recording"], transcribe:["Transcrever","Transcrire","Transcribe"],
  transcribing:["A transcrever…","Transcription…","Transcribing…"], transcription:["Transcrição","Transcription","Transcript"],
  audioError:["Não consegui usar o microfone. Verifica a permissão ou escreve a mensagem.","Microphone indisponible. Vérifie l’autorisation ou écris le message.","Couldn’t use the microphone. Check its permission or type the message."],
  transcriptionError:["Não consegui transcrever. Podes tentar novamente ou escrever.","Impossible de transcrire. Réessaie ou écris le message.","Couldn’t transcribe. Try again or type the message."],
  audioUnavailable:["A gravação não está disponível neste navegador.","L’enregistrement n’est pas disponible dans ce navigateur.","Recording is unavailable in this browser."],
  audioLimit:["O áudio deve ter até 60 segundos e 4 MB.","L’audio doit faire au plus 60 secondes et 4 Mo.","Audio must be at most 60 seconds and 4 MB."],
  editTranscript:["Revê ou corrige a transcrição no campo antes de enviar.","Relis ou corrige la transcription avant de l’envoyer.","Review or edit the transcript before sending it."],
  purchase:["Prévia da compra","Aperçu de l’achat","Purchase preview"],
  expense:["Prévia da despesa","Aperçu de la dépense","Expense preview"],
  sales_report:["Relatório de vendas (só leitura)","Rapport de ventes (lecture seule)","Sales report (read-only)"],
  unknown:["Não consegui classificar","Catégorie non identifiée","Couldn’t classify"],
  supplier:["Fornecedor","Fournisseur","Supplier"], date:["Data","Date","Date"],
  total:["Total","Total","Total"], payment:["Pagamento","Paiement","Payment"],
  cash:["Dinheiro","Espèces","Cash"], orange_money:["Orange Money","Orange Money","Orange Money"], unpaid:["A pagar","À payer","Unpaid"],
  subtotal:["Subtotal em falta","Sous-total manquant","Missing subtotal"],
  complete:["Responde na conversa com o que falta:","Indique ce qui manque dans la conversation :","Reply in the conversation with the missing details:"],
  duplicateHint:["Já há um lançamento com esta data e valor. Verifica se é outro comprovativo antes de guardar.","Une écriture a la même date et le même montant. Vérifie qu’il s’agit d’un autre reçu.","An entry has the same date and amount. Check that this is a different receipt."],
  readOnlyPilot:["Prévia do piloto: nada será registado.","Aperçu du pilote : rien ne sera enregistré.","Pilot preview: nothing will be saved."],
  stockConfirm:["O stock só muda após confirmação.","Le stock ne change qu’après confirmation.","Stock changes only after confirmation."],
  confirm:["Confirmar e guardar","Confirmer et enregistrer","Confirm and save"], correct:["Corrigir","Corriger","Correct"],
  history:["Histórico do assistente","Historique de l’assistant","Assistant history"],
  noHistory:["Ainda não há lançamentos confirmados.","Aucune écriture confirmée.","No confirmed entries yet."],
  historyError:["Não consegui consultar o histórico.","Impossible de consulter l’historique.","Couldn’t load the history."],
  duplicate:["Este comprovativo já foi registado. Nada foi alterado.","Ce reçu est déjà enregistré. Aucune modification.","This receipt is already recorded. Nothing changed."],
  saved:["Registo confirmado. Podes consultá-lo no painel.","Écriture confirmée. Consulte-la dans le tableau de bord.","Entry confirmed. You can find it in the dashboard."],
  photoError:["Escolhe uma foto JPG, PNG ou WebP de até 4 MB.","Choisis une photo JPG, PNG ou WebP de 4 Mo au maximum.","Choose a JPG, PNG or WebP photo up to 4 MB."],
  draftError:["Não consegui preparar a prévia. Confirma o ficheiro ou tenta novamente.","Aperçu indisponible. Vérifie le fichier ou réessaie.","Couldn’t prepare the preview. Check the file or try again."],
  saveError:["Não consegui confirmar. Podes tentar de novo. Se a prévia expirou, volta a analisar.","Confirmation impossible. Réessaie ou recrée l’aperçu s’il a expiré.","Couldn’t confirm. Try again, or create a fresh preview if it expired."],
  processing:["A processar o registo…","Traitement de l’écriture…","Processing the entry…"],
  stockList:["Produtos esgotados com stock controlado","Produits suivis en rupture de stock","Tracked products out of stock"],
  stockLimit:["Mostramos os primeiros 100 produtos.","Les 100 premiers produits sont affichés.","Showing the first 100 products."],
  missingSupplier:["Não encontrei um fornecedor único para","Je n’ai pas trouvé de fournisseur unique pour","I couldn’t find a unique supplier for"],
  home:["Painel","Tableau de bord","Dashboard"], sales:["Vendas","Ventes","Sales"], stock:["Stock","Stock","Stock"], suppliers:["Fornecedores","Fournisseurs","Suppliers"],
} as const;
const index={pt:0,fr:1,en:2} as const;
export const aiText=(language:AiLanguage,key:keyof typeof aiCopy)=>aiCopy[key][index[language]];
const missingCopy:Record<string,readonly[string,string]> = {
  "data":["date","date"],"total em FCFA":["total en FCFA","total in FCFA"],"forma de pagamento":["mode de paiement","payment method"],
  "descrição":["description","description"],"fornecedor":["fournisseur","supplier"],
  "tipo de registo":["type d’écriture","entry type"],
  "produtos, quantidades, unidades e subtotais":["produits, quantités, unités et sous-totaux","products, quantities, units and subtotals"],
  "confirmar a diferença entre os subtotais e o total":["vérifier l’écart entre les sous-totaux et le total","check the difference between subtotals and the total"],
  "fornecedor sem correspondência única no catálogo":["fournisseur sans correspondance unique dans le catalogue","supplier does not match a unique catalogue entry"],
  "produto/unidade por confirmar ou de compra por peso":["produit ou unité à vérifier, ou achat au poids","product/unit needs checking or is purchased by weight"],
  "produtos repetidos no documento":["produits répétés sur le document","duplicate products on the document"],
  "o documento não confirma uma compra de stock; verifica o recibo e os produtos":["le document ne confirme pas un achat de stock ; vérifie le reçu et les produits","the document does not confirm a stock purchase; check the receipt and products"],
};
export function localMissing(language:AiLanguage, value:string) {
  if(language==="pt")return value;
  return missingCopy[value]?.[language==="fr"?0:1]??aiText(language,"draftError");
}
