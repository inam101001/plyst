// Other names of common jobs, in the languages ads are written in. The base is the occupation list of
// ESCO (the European Commission's classification, see NOTICE), changed by hand: its official labels
// miss most of what employers write, and some name another job (its German "accountant" is
// "Controller"). A job with a more specific name of its own gets its own block, so that a payroll
// clerk is not listed for an accountant.

const TEXT = `
= accountant
en: Accountant | Bookkeeper | Financial Accountant | General Ledger Accountant
de: Buchhalter | Finanzbuchhalter | Bilanzbuchhalter | Kreditorenbuchhalter | Debitorenbuchhalter | Sachbearbeiter Buchhaltung | Sachbearbeiter Finanzbuchhaltung | Mitarbeiter Buchhaltung | Mitarbeiter Finanzbuchhaltung
fr: Comptable | Aide-comptable
es: Contable | Contador | Contadora
it: Contabile | Impiegato contabile
pt: Contabilista | Contador | Contadora
nl: Accountant | Boekhouder
pl: Księgowy | Księgowa | Samodzielny księgowy
sv: Redovisningsekonom | Bokförare
da: Regnskabsmedarbejder | Bogholder
no: Regnskapsfører | Regnskapsmedarbeider

= payroll clerk
en: Payroll Clerk | Payroll Specialist | Payroll Accountant | Payroll Officer
de: Lohnbuchhalter | Gehaltsbuchhalter | Lohnsachbearbeiter | Entgeltabrechner | Payroll Sachbearbeiter
fr: Gestionnaire de paie | Comptable paie
es: Administrativo de nóminas | Técnico de nóminas
it: Addetto paghe | Addetto buste paga
pt: Técnico de processamento salarial | Analista de folha de pagamento
nl: Salarisadministrateur
pl: Specjalista ds. płac
sv: Löneassistent | Lönekonsult
da: Lønbogholder
no: Lønningsmedarbeider

= auditor
en: Auditor | Financial Auditor
de: Wirtschaftsprüfer | Prüfungsassistent | Revisor
fr: Auditeur financier
es: Auditor
it: Revisore contabile
pt: Auditor
nl: Auditor
pl: Audytor
sv: Revisor
da: Revisor
no: Revisor

= financial analyst
en: Financial Analyst | Finance Analyst | FP&A Analyst
de: Finanzanalyst | Financial Analyst
fr: Analyste financier
es: Analista financiero
it: Analista finanziario
pt: Analista financeiro
nl: Financieel analist
pl: Analityk finansowy
sv: Finansanalytiker
da: Finansanalytiker
no: Finansanalytiker

= controller
en: Financial Controller | Controller | Business Controller
de: Controller | Finanzcontroller
fr: Contrôleur de gestion | Contrôleur financier
es: Controller financiero | Controller de gestión
it: Controller | Controller di gestione
pt: Controller | Controlador de gestão
nl: Controller | Business controller
pl: Kontroler finansowy
sv: Controller
da: Controller
no: Controller

= tax adviser
en: Tax Advisor | Tax Adviser | Tax Consultant
de: Steuerberater | Steuerfachangestellte | Steuerfachangestellter | Steuerfachwirt
fr: Fiscaliste | Conseiller fiscal
es: Asesor fiscal
it: Consulente fiscale | Fiscalista
pt: Consultor fiscal
nl: Belastingadviseur
pl: Doradca podatkowy
sv: Skatterådgivare
da: Skatterådgiver
no: Skatterådgiver

= data analyst
en: Data Analyst | BI Analyst | Business Intelligence Analyst | Data Warehouse Analyst | Reporting Analyst | Insights Analyst | Product Analyst | Analytics Engineer
de: Datenanalyst | Datenanalytiker
fr: Analyste de données | Analyste data
es: Analista de datos
it: Analista dati | Analista di dati
pt: Analista de dados
nl: Data-analist | Data analist
pl: Analityk danych
sv: Dataanalytiker
da: Dataanalytiker
no: Dataanalytiker

= data scientist
en: Data Scientist | Machine Learning Scientist
de: Datenwissenschaftler | Data Scientist
fr: Data scientist
es: Científico de datos
it: Data scientist
pt: Cientista de dados
nl: Data scientist
pl: Data scientist
sv: Data scientist
da: Data scientist
no: Data scientist

= data engineer
en: Data Engineer
de: Dateningenieur | Data Engineer
fr: Ingénieur data | Ingénieur de données
es: Ingeniero de datos
it: Ingegnere dei dati | Data engineer
pt: Engenheiro de dados
nl: Data engineer
pl: Inżynier danych
sv: Dataingenjör
da: Dataingeniør
no: Dataingeniør

= software developer
also: backend developer | frontend developer | full stack developer | mobile developer
en: Software Developer | Software Engineer | Application Developer | Web Developer | Java Developer | Python Developer
de: Softwareentwickler | Anwendungsentwickler | Webentwickler | Programmierer | Software Developer
fr: Développeur logiciel | Développeur web | Ingénieur logiciel
es: Desarrollador de software | Desarrollador web | Programador
it: Sviluppatore software | Sviluppatore web | Programmatore
pt: Desenvolvedor de software | Programador | Engenheiro de software
nl: Softwareontwikkelaar | Software ontwikkelaar | Webontwikkelaar
pl: Programista | Deweloper
sv: Mjukvaruutvecklare | Systemutvecklare | Webbutvecklare
da: Softwareudvikler | Webudvikler
no: Programvareutvikler | Systemutvikler | Webutvikler

= backend developer
en: Backend Developer | Backend Engineer | Backend Software Engineer | Backend Software Developer
de: Backend Entwickler
fr: Développeur backend
es: Desarrollador backend

= frontend developer
en: Frontend Developer | Frontend Engineer | Frontend Software Engineer | Frontend Software Developer
de: Frontend Entwickler
fr: Développeur frontend
es: Desarrollador frontend

= full stack developer
en: Full Stack Developer | Full Stack Engineer | Full Stack Software Engineer | Full Stack Software Developer
de: Full Stack Entwickler
fr: Développeur full stack
es: Desarrollador full stack

= mobile developer
en: Mobile Developer | Mobile Application Developer | Mobile Software Engineer | iOS Developer | Android Developer

= devops engineer
en: DevOps Engineer | Site Reliability Engineer | Platform Engineer | Cloud Engineer
de: DevOps Ingenieur | Cloud Engineer
fr: Ingénieur DevOps
es: Ingeniero DevOps
it: Ingegnere DevOps
pt: Engenheiro DevOps
nl: DevOps engineer
pl: Inżynier DevOps

= software tester
en: Software Tester | QA Engineer | Test Engineer | Software Test Engineer
de: Softwaretester | Testingenieur
fr: Testeur logiciel
es: Tester de software
it: Software tester
pt: Testador de software
nl: Software tester
pl: Tester oprogramowania

= system administrator
en: System Administrator | Systems Administrator | IT Administrator
de: Systemadministrator | IT-Administrator | Fachinformatiker Systemintegration
fr: Administrateur systèmes
es: Administrador de sistemas
it: Sistemista | Amministratore di sistema
pt: Administrador de sistemas
nl: Systeembeheerder
pl: Administrator systemów
sv: Systemadministratör
da: Systemadministrator
no: Systemadministrator

= network engineer
en: Network Engineer | Network Administrator
de: Netzwerktechniker | Netzwerkadministrator | Netzwerkingenieur
fr: Ingénieur réseau | Administrateur réseau
es: Ingeniero de redes
it: Ingegnere di rete | Sistemista di rete
pt: Engenheiro de redes
nl: Netwerkbeheerder | Network engineer
pl: Inżynier sieci

= it support
en: IT Support Technician | IT Support Specialist | Help Desk Technician | Service Desk Analyst
de: IT-Supporter | IT-Support Mitarbeiter | Helpdesk Mitarbeiter | Mitarbeiter IT-Support
fr: Technicien support informatique
es: Técnico de soporte informático
it: Tecnico help desk
pt: Técnico de suporte
nl: Helpdeskmedewerker
pl: Specjalista helpdesk

= business analyst
en: Business Analyst | IT Business Analyst
de: Business Analyst | Geschäftsanalyst
fr: Analyste d'affaires | Business analyst
es: Analista de negocio
it: Business analyst
pt: Analista de negócios
nl: Business analist
pl: Analityk biznesowy

= product manager
en: Product Manager | Product Owner
de: Produktmanager | Product Manager
fr: Chef de produit
es: Jefe de producto | Product manager
it: Product manager | Responsabile di prodotto
pt: Gestor de produto | Gerente de produto
nl: Productmanager
pl: Product manager | Menedżer produktu
sv: Produktchef | Produktägare
da: Produktchef
no: Produktsjef

= project manager
en: Project Manager | Project Lead
de: Projektmanager | Projektleiter
fr: Chef de projet
es: Jefe de proyecto | Gestor de proyectos
it: Project manager | Responsabile di progetto
pt: Gestor de projetos | Gerente de projetos
nl: Projectmanager | Projectleider
pl: Kierownik projektu
sv: Projektledare
da: Projektleder
no: Prosjektleder

= marketing manager
en: Marketing Manager | Growth Manager | Brand Manager | Campaign Manager | Performance Marketing Manager | Performance Marketing | Marketing Communications Manager | Marketing Specialist | Specialist Marketing
de: Marketingmanager | Marketing Manager | Marketingreferent | Referent Marketing
fr: Responsable marketing | Chargé de marketing
es: Responsable de marketing | Director de marketing
it: Marketing manager | Responsabile marketing
pt: Gestor de marketing | Gerente de marketing
nl: Marketingmanager | Marketeer
pl: Specjalista ds. marketingu | Menedżer marketingu
sv: Marknadsförare | Marknadschef
da: Marketingmanager | Marketingkoordinator
no: Markedsfører | Markedssjef

= sales manager
en: Sales Manager | Head of Sales
de: Vertriebsleiter | Sales Manager | Verkaufsleiter
fr: Directeur commercial | Responsable des ventes
es: Director de ventas | Jefe de ventas
it: Responsabile vendite
pt: Gestor de vendas | Gerente de vendas
nl: Salesmanager | Verkoopleider
pl: Kierownik sprzedaży
sv: Säljchef
da: Salgschef
no: Salgssjef

= sales representative
en: Sales Representative | Sales Executive | Account Executive | Sales Development Representative
de: Vertriebsmitarbeiter | Außendienstmitarbeiter | Vertriebsaußendienst | Mitarbeiter Vertrieb
fr: Commercial | Attaché commercial
es: Comercial | Representante comercial
it: Agente di commercio | Commerciale
pt: Vendedor | Representante comercial
nl: Vertegenwoordiger | Accountmanager
pl: Przedstawiciel handlowy
sv: Säljare
da: Sælger
no: Selger

= account manager
en: Account Manager | Key Account Manager | Customer Success Manager
de: Key Account Manager | Kundenmanager
fr: Responsable grands comptes
es: Gestor de cuentas
it: Account manager
pt: Gestor de contas
nl: Accountmanager
pl: Opiekun klienta

= shop assistant
en: Shop Assistant | Sales Assistant | Retail Assistant | Store Assistant | Sales Associate
de: Verkäufer | Verkäuferin | Verkaufsmitarbeiter | Mitarbeiter Verkauf
fr: Vendeur | Vendeuse | Employé de magasin
es: Dependiente | Dependienta | Vendedor de tienda
it: Commesso | Commessa | Addetto alle vendite
pt: Lojista | Assistente de loja
nl: Winkelmedewerker | Verkoopmedewerker
pl: Sprzedawca | Ekspedient
sv: Butikssäljare | Butiksmedarbetare
da: Butiksassistent | Butiksmedarbejder
no: Butikkmedarbeider

= cashier
en: Cashier
de: Kassierer | Mitarbeiter Kasse
fr: Caissier | Caissière | Hôte de caisse | Hôtesse de caisse
es: Cajero | Cajera
it: Cassiere | Cassiera
pt: Operador de caixa
nl: Kassamedewerker | Caissière
pl: Kasjer | Kasjerka
sv: Kassör
da: Kasseassistent
no: Kassemedarbeider

= store manager
en: Store Manager | Shop Manager
de: Filialleiter | Storemanager | Marktleiter
fr: Responsable de magasin | Directeur de magasin
es: Encargado de tienda | Jefe de tienda
it: Store manager | Responsabile di negozio
pt: Gerente de loja
nl: Winkelmanager | Filiaalmanager
pl: Kierownik sklepu
sv: Butikschef
da: Butikschef
no: Butikksjef

= customer service
en: Customer Service Representative | Customer Service Agent | Customer Support Specialist | Customer Support Agent | Call Centre Agent | Call Center Agent
de: Kundenberater | Kundenbetreuer | Mitarbeiter Kundenservice | Call Center Agent | Mitarbeiter Callcenter
fr: Conseiller clientèle | Téléconseiller
es: Atención al cliente | Teleoperador
it: Operatore call center | Addetto al servizio clienti
pt: Atendimento ao cliente | Operador de call center
nl: Klantenservicemedewerker
pl: Specjalista ds. obsługi klienta
sv: Kundtjänstmedarbetare
da: Kundeservicemedarbejder
no: Kundeservicemedarbeider | Kundebehandler

= receptionist
en: Receptionist | Front Desk Agent
de: Rezeptionist | Empfangsmitarbeiter | Mitarbeiter Empfang | Hotelfachfrau | Hotelfachmann
fr: Réceptionniste
es: Recepcionista
it: Receptionist | Addetto al ricevimento
pt: Rececionista | Recepcionista
nl: Receptionist | Receptioniste
pl: Recepcjonista | Recepcjonistka
sv: Receptionist
da: Receptionist
no: Resepsjonist

= office clerk
en: Office Clerk | Administrative Assistant | Office Assistant | Office Manager | Secretary | Executive Assistant
de: Sachbearbeiter | Bürokaufmann | Bürokauffrau | Kauffrau für Büromanagement | Sekretär | Sekretärin | Teamassistenz | Assistenz der Geschäftsführung
fr: Assistant administratif | Secrétaire
es: Administrativo | Secretario | Secretaria
it: Impiegato amministrativo | Segretaria
pt: Assistente administrativo | Secretária
nl: Administratief medewerker | Secretaresse
pl: Pracownik biurowy | Sekretarka
sv: Administratör | Sekreterare
da: Kontorassistent | Sekretær
no: Kontormedarbeider | Sekretær

= hr specialist
en: HR Specialist | HR Generalist | HR Officer | HR Manager | Human Resources Manager | HR Business Partner
de: Personalreferent | Personalsachbearbeiter | HR Manager | Personalleiter
fr: Chargé des ressources humaines | Responsable des ressources humaines
es: Técnico de recursos humanos | Responsable de recursos humanos
it: Responsabile risorse umane | Addetto risorse umane
pt: Técnico de recursos humanos
nl: HR-adviseur | Personeelsadviseur
pl: Specjalista ds. kadr | Specjalista HR
sv: HR-specialist | Personalchef
da: HR-konsulent
no: HR-rådgiver

= recruiter
en: Recruiter | Recruitment Consultant | Talent Acquisition Specialist
de: Recruiter | Personalberater
fr: Recruteur | Chargé de recrutement
es: Reclutador | Técnico de selección
it: Recruiter
pt: Recrutador
nl: Recruiter
pl: Rekruter
sv: Rekryterare
da: Rekrutteringskonsulent
no: Rekrutterer

= lawyer
en: Lawyer | Legal Counsel | Attorney | Solicitor
de: Rechtsanwalt | Jurist | Volljurist | Syndikusrechtsanwalt
fr: Avocat | Juriste
es: Abogado | Abogada
it: Avvocato
pt: Advogado | Advogada
nl: Advocaat | Jurist
pl: Prawnik | Radca prawny
sv: Jurist | Advokat
da: Jurist | Advokat
no: Jurist | Advokat

= designer
en: Graphic Designer | Visual Designer
de: Grafikdesigner | Mediengestalter
fr: Graphiste
es: Diseñador gráfico
it: Grafico | Graphic designer
pt: Designer gráfico
nl: Grafisch ontwerper | Grafisch vormgever
pl: Grafik | Projektant graficzny
sv: Grafisk formgivare
da: Grafisk designer
no: Grafisk designer

= ux designer
en: UX Designer | UI Designer | UX/UI Designer | Product Designer
de: UX Designer | UI Designer
fr: Designer UX
es: Diseñador UX
it: UX designer
pt: Designer UX
nl: UX designer
pl: Projektant UX

= content writer
en: Content Writer | Copywriter | Content Manager
de: Texter | Redakteur | Content Manager
fr: Rédacteur web
es: Redactor de contenidos
it: Copywriter | Redattore
pt: Redator
nl: Copywriter | Tekstschrijver
pl: Copywriter
sv: Skribent | Copywriter
da: Tekstforfatter
no: Tekstforfatter

= translator
en: Translator
de: Übersetzer
fr: Traducteur | Traductrice
es: Traductor | Traductora
it: Traduttore | Traduttrice
pt: Tradutor | Tradutora
nl: Vertaler
pl: Tłumacz
sv: Översättare
da: Oversætter
no: Oversetter

= teacher
en: Teacher
de: Lehrer | Lehrkraft
fr: Enseignant | Professeur
es: Profesor | Profesora | Maestro | Maestra
it: Insegnante | Docente
pt: Professor | Professora
nl: Leraar | Docent
pl: Nauczyciel | Nauczycielka
sv: Lärare
da: Lærer
no: Lærer

= kindergarten teacher
en: Kindergarten Teacher | Early Years Teacher | Nursery Teacher | Childcare Worker
de: Erzieher | Erzieherin | Pädagogische Fachkraft | Kinderpfleger
fr: Éducateur de jeunes enfants | Auxiliaire de puériculture
es: Educador infantil | Maestro de educación infantil
it: Educatrice | Maestra d'infanzia
pt: Educador de infância
nl: Pedagogisch medewerker | Kleuterleerkracht
pl: Nauczyciel przedszkola
sv: Förskollärare | Barnskötare
da: Pædagog
no: Barnehagelærer

= social worker
en: Social Worker
de: Sozialarbeiter | Sozialpädagoge
fr: Assistant social | Assistante sociale
es: Trabajador social | Trabajadora social
it: Assistente sociale
pt: Assistente social
nl: Maatschappelijk werker
pl: Pracownik socjalny
sv: Socionom | Kurator
da: Socialrådgiver
no: Sosionom | Sosialarbeider

= nurse
en: Nurse | Registered Nurse | Staff Nurse
de: Pflegefachkraft | Pflegefachfrau | Pflegefachmann | Krankenpfleger | Krankenschwester | Gesundheits- und Krankenpfleger | Altenpfleger
fr: Infirmier | Infirmière
es: Enfermero | Enfermera
it: Infermiere | Infermiera
pt: Enfermeiro | Enfermeira
nl: Verpleegkundige
pl: Pielęgniarka | Pielęgniarz
sv: Sjuksköterska
da: Sygeplejerske
no: Sykepleier

= care assistant
en: Care Assistant | Healthcare Assistant | Nursing Assistant | Caregiver | Care Worker
de: Pflegehelfer | Pflegehilfskraft | Pflegeassistent | Altenpflegehelfer | Betreuungskraft
fr: Aide-soignant | Aide-soignante | Auxiliaire de vie
es: Auxiliar de enfermería | Gerocultor
it: Operatore socio-sanitario | Badante
pt: Auxiliar de ação médica | Cuidador
nl: Verzorgende | Zorghulp | Helpende
pl: Opiekun medyczny | Opiekunka
sv: Undersköterska | Vårdbiträde
da: Social- og sundhedshjælper | Social- og sundhedsassistent
no: Helsefagarbeider | Pleieassistent

= doctor
en: Doctor | Physician | General Practitioner
de: Arzt | Ärztin | Facharzt | Assistenzarzt | Oberarzt
fr: Médecin
es: Médico | Médica
it: Medico
pt: Médico | Médica
nl: Arts | Huisarts
pl: Lekarz
sv: Läkare
da: Læge
no: Lege

= physiotherapist
en: Physiotherapist | Physical Therapist
de: Physiotherapeut
fr: Kinésithérapeute
es: Fisioterapeuta
it: Fisioterapista
pt: Fisioterapeuta
nl: Fysiotherapeut
pl: Fizjoterapeuta
sv: Fysioterapeut | Sjukgymnast
da: Fysioterapeut
no: Fysioterapeut

= pharmacist
en: Pharmacist
de: Apotheker
fr: Pharmacien | Pharmacienne
es: Farmacéutico | Farmacéutica
it: Farmacista
pt: Farmacêutico | Farmacêutica
nl: Apotheker
pl: Farmaceuta
sv: Farmaceut | Apotekare
da: Farmaceut
no: Farmasøyt

= medical assistant
en: Medical Assistant | Medical Secretary
de: Medizinische Fachangestellte | Medizinischer Fachangestellter | Arzthelferin
fr: Assistant médical | Secrétaire médicale
es: Auxiliar de clínica
it: Assistente di studio medico
pt: Assistente de consultório
nl: Doktersassistent | Doktersassistente
pl: Asystent medyczny
sv: Medicinsk sekreterare
da: Lægesekretær
no: Helsesekretær

= chef
en: Chef | Cook | Chef de Partie | Sous Chef
de: Koch | Köchin | Küchenchef
fr: Cuisinier | Cuisinière | Chef de cuisine
es: Cocinero | Cocinera
it: Cuoco | Cuoca
pt: Cozinheiro | Cozinheira
nl: Kok
pl: Kucharz | Kucharka
sv: Kock
da: Kok
no: Kokk

= kitchen helper
en: Kitchen Assistant | Kitchen Helper | Kitchen Porter | Dishwasher
de: Küchenhilfe | Küchenhelfer | Spülkraft
fr: Aide de cuisine | Plongeur
es: Ayudante de cocina
it: Aiuto cuoco | Lavapiatti
pt: Ajudante de cozinha
nl: Keukenhulp | Afwasser
pl: Pomoc kuchenna
sv: Köksbiträde | Diskare
da: Køkkenmedhjælper
no: Kjøkkenassistent

= waiter
en: Waiter | Waitress | Server
de: Kellner | Servicekraft | Restaurantfachmann | Restaurantfachfrau | Mitarbeiter Service
fr: Serveur | Serveuse
es: Camarero | Camarera | Mesero
it: Cameriere | Cameriera
pt: Empregado de mesa | Garçom
nl: Ober | Serveerster | Medewerker bediening
pl: Kelner | Kelnerka
sv: Servitör | Servitris
da: Tjener
no: Servitør

= bartender
en: Bartender | Barkeeper | Barista
de: Barkeeper | Barista
fr: Barman | Barmaid | Barista
es: Barman | Barista
it: Barista | Bartender
pt: Barman | Barista
nl: Barman | Barista
pl: Barman | Barista
sv: Bartender | Barista
da: Bartender | Barista
no: Bartender | Barista

= cleaner
en: Cleaner | Housekeeper | Room Attendant | Cleaning Operative
de: Reinigungskraft | Reiniger | Raumpfleger | Zimmermädchen | Housekeeper | Mitarbeiter Reinigung
fr: Agent d'entretien | Agent de nettoyage | Femme de chambre
es: Limpiador | Limpiadora | Camarera de pisos
it: Addetto alle pulizie | Addetta alle pulizie
pt: Empregado de limpeza | Auxiliar de limpeza
nl: Schoonmaker | Schoonmaakmedewerker
pl: Sprzątaczka | Pracownik sprzątający | Pokojówka
sv: Städare | Lokalvårdare
da: Rengøringsassistent
no: Renholder

= security guard
en: Security Guard | Security Officer
de: Sicherheitsmitarbeiter | Sicherheitskraft | Wachmann
fr: Agent de sécurité
es: Vigilante de seguridad | Guardia de seguridad
it: Guardia giurata | Addetto alla sicurezza
pt: Vigilante | Segurança
nl: Beveiliger
pl: Pracownik ochrony
sv: Väktare | Ordningsvakt
da: Vagt | Sikkerhedsvagt
no: Vekter

= truck driver
en: Truck Driver | HGV Driver | Lorry Driver
de: Berufskraftfahrer | LKW-Fahrer | Kraftfahrer
fr: Chauffeur poids lourd | Conducteur routier
es: Conductor de camión | Camionero
it: Autista di camion | Camionista
pt: Motorista de pesados | Camionista
nl: Vrachtwagenchauffeur
pl: Kierowca ciężarówki | Kierowca C+E
sv: Lastbilschaufför
da: Lastbilchauffør
no: Lastebilsjåfør

= delivery driver
en: Delivery Driver | Courier
de: Lieferfahrer | Auslieferungsfahrer | Kurierfahrer | Paketzusteller | Zusteller
fr: Chauffeur-livreur | Livreur
es: Repartidor | Repartidora
it: Fattorino | Corriere
pt: Motorista de entregas | Estafeta
nl: Bezorger | Koerier
pl: Kurier | Dostawca
sv: Budbilsförare
da: Bud | Chauffør
no: Budbilsjåfør

= bus driver
en: Bus Driver
de: Busfahrer | Omnibusfahrer
fr: Conducteur de bus | Conducteur de car
es: Conductor de autobús
it: Autista di autobus
pt: Motorista de autocarro
nl: Buschauffeur
pl: Kierowca autobusu
sv: Bussförare
da: Buschauffør
no: Bussjåfør

= warehouse worker
en: Warehouse Worker | Warehouse Operative | Warehouse Operator | Warehouse Associate | Warehouse Assistant | Warehouse Clerk | Warehouse Specialist | Order Picker | Picker Packer | Packer | Fulfillment Associate | Fulfilment Associate | Operator Warehouse
de: Lagerarbeiter | Lagerhelfer | Lagermitarbeiter | Lagerist | Mitarbeiter Lager | Mitarbeiter im Lager | Mitarbeiter Logistik | Mitarbeiter Store Logistik | Fachkraft für Lagerlogistik | Fachlagerist | Kommissionierer | Verpacker | Versandmitarbeiter
fr: Magasinier | Préparateur de commandes | Manutentionnaire
es: Mozo de almacén | Preparador de pedidos | Operario de almacén
it: Magazziniere | Addetto al magazzino
pt: Operador de armazém | Auxiliar de armazém | Separador
nl: Magazijnmedewerker | Orderpicker | Logistiek medewerker
pl: Magazynier | Pracownik magazynu
sv: Lagerarbetare | Lagermedarbetare | Truckförare
da: Lagermedarbejder | Lagerarbejder
no: Lagermedarbeider | Lagerarbeider

= warehouse manager
en: Warehouse Manager | Warehouse Supervisor | Warehouse Lead | Warehouse Process Manager | Warehouse Design Manager
de: Lagerleiter | Leiter Lager | Schichtleiter Lager | Teamleiter Lager | Lagermeister
fr: Responsable d'entrepôt | Chef d'entrepôt
es: Jefe de almacén | Encargado de almacén
it: Responsabile di magazzino
pt: Responsável de armazém
nl: Magazijnchef | Teamleider magazijn
pl: Kierownik magazynu
sv: Lagerchef
da: Lagerchef
no: Lagersjef

= forklift driver
en: Forklift Driver | Forklift Operator
de: Staplerfahrer | Gabelstaplerfahrer
fr: Cariste
es: Carretillero
it: Carrellista | Mulettista
pt: Operador de empilhador
nl: Heftruckchauffeur
pl: Operator wózka widłowego
sv: Truckförare
da: Truckfører
no: Truckfører

= production worker
en: Production Worker | Production Operator | Production Assistant | Assembly Worker | Assembler
de: Produktionsmitarbeiter | Produktionshelfer | Mitarbeiter Produktion | Montagemitarbeiter | Monteur
fr: Opérateur de production | Agent de production
es: Operario de producción
it: Addetto alla produzione | Operaio di produzione
pt: Operador de produção | Operário de produção
nl: Productiemedewerker
pl: Pracownik produkcji | Operator produkcji
sv: Produktionsmedarbetare | Montör
da: Produktionsmedarbejder
no: Produksjonsmedarbeider

= machine operator
en: Machine Operator | CNC Operator
de: Maschinenbediener | Maschinenführer | Anlagenführer | CNC-Fräser | Zerspanungsmechaniker
fr: Conducteur de machine
es: Operador de máquinas
it: Operatore macchine
pt: Operador de máquinas
nl: Machineoperator
pl: Operator maszyn
sv: Maskinoperatör
da: Maskinoperatør
no: Maskinoperatør

= electrician
en: Electrician | Electrical Fitter
de: Elektriker | Elektroniker | Elektroinstallateur
fr: Électricien
es: Electricista
it: Elettricista
pt: Eletricista
nl: Elektricien | Elektromonteur
pl: Elektryk
sv: Elektriker
da: Elektriker
no: Elektriker

= plumber
en: Plumber | Heating Engineer
de: Anlagenmechaniker | Klempner | Sanitärinstallateur
fr: Plombier | Chauffagiste
es: Fontanero | Plomero
it: Idraulico
pt: Canalizador | Encanador
nl: Loodgieter
pl: Hydraulik
sv: Rörmokare
da: VVS-installatør | Blikkenslager
no: Rørlegger

= mechanic
en: Mechanic | Vehicle Technician | Car Mechanic
de: Mechaniker | Mechatroniker | Kfz-Mechatroniker | Industriemechaniker
fr: Mécanicien
es: Mecánico | Mecánica
it: Meccanico
pt: Mecânico
nl: Monteur | Automonteur
pl: Mechanik
sv: Mekaniker
da: Mekaniker
no: Mekaniker

= welder
en: Welder
de: Schweißer
fr: Soudeur
es: Soldador
it: Saldatore
pt: Soldador
nl: Lasser
pl: Spawacz
sv: Svetsare
da: Svejser
no: Sveiser

= carpenter
en: Carpenter | Joiner
de: Tischler | Schreiner | Zimmerer
fr: Menuisier | Charpentier
es: Carpintero
it: Falegname | Carpentiere
pt: Carpinteiro
nl: Timmerman
pl: Stolarz | Cieśla
sv: Snickare
da: Tømrer | Snedker
no: Tømrer | Snekker

= painter
en: Painter | Painter and Decorator
de: Maler | Lackierer
fr: Peintre
es: Pintor
it: Imbianchino | Verniciatore
pt: Pintor
nl: Schilder
pl: Malarz | Lakiernik
sv: Målare
da: Maler
no: Maler

= construction worker
en: Construction Worker | Labourer | Construction Labourer
de: Bauhelfer | Bauarbeiter
fr: Ouvrier du bâtiment | Manœuvre
es: Peón de obra | Obrero de construcción
it: Operaio edile | Manovale
pt: Servente de obra | Pedreiro
nl: Bouwvakker | Grondwerker
pl: Pracownik budowlany
sv: Byggnadsarbetare
da: Bygningsarbejder
no: Bygningsarbeider

= mechanical engineer
en: Mechanical Engineer | Mechanical Design Engineer
de: Maschinenbauingenieur | Konstrukteur | Ingenieur Maschinenbau
fr: Ingénieur mécanique
es: Ingeniero mecánico
it: Ingegnere meccanico
pt: Engenheiro mecânico
nl: Werktuigbouwkundig engineer
pl: Inżynier mechanik
sv: Maskiningenjör
da: Maskiningeniør
no: Maskiningeniør

= electrical engineer
en: Electrical Engineer | Electronics Engineer
de: Elektroingenieur | Ingenieur Elektrotechnik | Elektronikentwickler
fr: Ingénieur électricien | Ingénieur électronique
es: Ingeniero eléctrico | Ingeniero electrónico
it: Ingegnere elettrico | Ingegnere elettronico
pt: Engenheiro eletrotécnico
nl: Elektrotechnisch engineer
pl: Inżynier elektryk
sv: Elektroingenjör
da: Elektroingeniør
no: Elektroingeniør

= civil engineer
en: Civil Engineer | Structural Engineer | Site Engineer
de: Bauingenieur | Bauleiter
fr: Ingénieur génie civil | Conducteur de travaux
es: Ingeniero civil
it: Ingegnere civile
pt: Engenheiro civil
nl: Civiel ingenieur
pl: Inżynier budownictwa
sv: Byggingenjör
da: Bygningsingeniør
no: Byggingeniør

= architect
en: Architect
de: Architekt
fr: Architecte
es: Arquitecto | Arquitecta
it: Architetto
pt: Arquiteto
nl: Architect
pl: Architekt
sv: Arkitekt
da: Arkitekt
no: Arkitekt

= software architect
en: Software Architect | Solution Architect | Solutions Architect | Enterprise Architect | Data Architect | Cloud Architect
de: Softwarearchitekt | IT-Architekt

= quality manager
en: Quality Manager | Quality Assurance Manager | Quality Specialist
de: Qualitätsmanager | Qualitätsmanagementbeauftragter
fr: Responsable qualité
es: Responsable de calidad
it: Responsabile qualità
pt: Gestor da qualidade
nl: Kwaliteitsmanager
pl: Specjalista ds. jakości

= buyer
en: Buyer | Purchasing Manager | Procurement Specialist | Procurement Manager
de: Einkäufer | Sachbearbeiter Einkauf
fr: Acheteur
es: Comprador
it: Buyer | Addetto acquisti
pt: Comprador
nl: Inkoper
pl: Specjalista ds. zakupów
sv: Inköpare
da: Indkøber
no: Innkjøper

= logistics coordinator
en: Logistics Coordinator | Logistics Planner | Logistics Specialist | Supply Chain Specialist | Dispatcher
de: Disponent | Logistikplaner | Speditionskaufmann
fr: Coordinateur logistique | Affréteur
es: Coordinador de logística
it: Addetto logistica
pt: Coordenador de logística
nl: Logistiek planner
pl: Specjalista ds. logistyki | Spedytor
sv: Logistiker | Transportplanerare
da: Disponent
no: Disponent

= consultant
en: Consultant | Management Consultant | Business Consultant
de: Berater | Unternehmensberater | Consultant
fr: Consultant
es: Consultor | Consultora
it: Consulente
pt: Consultor
nl: Consultant | Adviseur
pl: Konsultant | Doradca
sv: Konsult
da: Konsulent
no: Konsulent
`;

/** `also`: the narrower jobs a person who typed this one is looking for too. */
export type Occupation = { id: string; also: string[]; names: Record<string, string[]> };

export const OCCUPATIONS: Occupation[] = TEXT.trim().split(/\n\n+/).map((block) => {
  const [head, ...lines] = block.split("\n");
  const entries = lines.map((line): [string, string[]] => {
    const [key, names] = line.split(": ");
    return [key!, names!.split(" | ")];
  });
  const { also = [], ...names } = Object.fromEntries(entries);
  return { id: head!.slice(2), also, names };
});
