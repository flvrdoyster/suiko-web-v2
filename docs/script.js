var AUDIOBUFFSIZE = 1024;
const AUDIO_RING_SIZE = 64000;
const AUDIO_LAG_WINDOW = 96;
const AUDIO_LAG_LIMIT = AUDIOBUFFSIZE * 4 * 2;
const AUDIO_LAG_TARGET = AUDIOBUFFSIZE * 2;
const AUDIO_FADE_FRAMES = 256;

const SaveTypes = {
	Savestate: "savestate",
	Disk: "disk",
	ISO: "iso",
	BaseImage: "baseimage",
}


class SuikoEmulator {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.ctx = this.canvas.getContext('2d');
		this.rgbaDestination = new Uint8ClampedArray(640 * 480 * 4);
        this.showFPS = true;
        this.onscreenKeyboard = false;
        this.lastHeapLength = 0;
        this.rom_name = '';
        this.rom_size = 0;
        this.iosMode = false;
        this.base_name = '';
        this.initCount = 0;
        this.canvasHeight = 480;
        this.ram = 32;
        this.initialHardDrive = 'hd_520';
        this.dosVersion = '7.1';
        this.iso_loaded = false;
        this.noIso = false;
        this.importedFileNames = [];
        this.isSpecialHandler = false;
        this.img_loaded = false;
        this.cueFile = '';
        this.hasBinCue = false;
        this.audioInited = false;
        this.dblistSavestates = [];
        this.dblistBaseImages = [];
        this.dblistIsos = [];
        this.multiFiles = [];
        this.multiFileMode = false;
        this.singleFileUpload = false;
        this.loading = true;
        this.isoName = '';
        this.noCloudSave = true;
        this.compareCount = 0;
        this.doIntegrityCheck = false;
        this.showLoadAndSavestate = false;
        this.loadSavestateAfterBoot = false;
        this.autoKeyboard = false;
        this.autoKeyboardTimer = 0;
        this.autoKeyboardInterval = 48*180; //three minutes (audioprocessrecurring gets called 48 times a second)
        this.lastCalledTime = new Date();
        this.fpscounter = 0;
        this.currentfps = 0;
        this.fpsInterval = 1000 / 60;
        this.then = Date.now();
        this.hardDiskFallbackFromFloppy = false;
        this.ranWindowsSetup = false;
        this.win95InstallationFix = false;
        this.winNotFoundCommands = '';
        this.doswasmxBatFound = false;

        this.specialFileHandlers = 
        [
            '.7z',
            '.zip',
            '.bin',
            '.cue',
            '.img',
            '.iso'
        ];

        this.rivetsData = {
            mobileMode: false,
            darkMode: false,
            inputController: null,
			cpu: 'auto',
            beforeEmulatorStarted: true,
            loggedIn: false,
            romList: [],
            password: '',
            message: '',
            moduleInitializing: true,
            dblistDisks: [],
            settings: {
                CLOUDSAVEURL: "",
                DEFAULTIMG: ""
            },
            isoMounted: false,
            noLocalSave: true,
            floppyMounted: false,
            isDosMode: true,
            lblError: '',
            initialInstallation: false,
            changeCD: false,
            changeFloppy: false,
            loadFloppy: false,
            noCopyImport: false,
        };

        this.configuration = {
            startupScript: '',
        }

        //comes from settings.js
        this.rivetsData.settings = window["DOSWASMSETTINGS"];

        if (window["ROMLIST"].length > 0)
        {
            window["ROMLIST"].forEach(rom => {
                this.rivetsData.romList.push(rom);
            });
        }
        

        this.detectBrowser();
        this.createDB();
        this.retrieveSettings();
    }

    detectBrowser(){
        if (navigator.userAgent.toLocaleLowerCase().includes('iphone'))
        {
            this.iosMode = true;
            try {
                let iosVersion = navigator.userAgent.substring(navigator.userAgent.indexOf("iPhone OS ") + 10);
                iosVersion = iosVersion.substring(0, iosVersion.indexOf(' '));
                iosVersion = iosVersion.substring(0, iosVersion.indexOf('_'));
                this.iosVersion = parseInt(iosVersion);
            } catch (err) { }
        }
        this.rivetsData.mobileMode = false;

        // firefox only supports 250 megs??
        if (navigator.userAgent.toLocaleLowerCase().includes('firefox'))
        {
            this.initialHardDrive = 'hd_250';
        }

        if (this.iosMode)
        {
            this.initialHardDrive = 'hd -size 25';
        }

        if (this.rivetsData.mobileMode)
        {
            this.canvasHeight = window.innerWidth / 2;
            console.log('detected mobile mode - canvasheight: ' + this.canvasHeight)
        }
    }

    configureEmulator(){

        let size = localStorage.getItem('doswasmx-height');
        if (size) {
            console.log('size found');
            let sizeNum = parseInt(size);
            this.canvasHeight = sizeNum;
        }

        this.resizeCanvas();

        this.rivetsData.inputController.setupMouseMode();
        this.rivetsData.inputController.setupGamePad();

        //start raf loop
        this.onAnimationFrame();
    }
        
    onAnimationFrame() {

        window.requestAnimationFrame(emulator.onAnimationFrame);

        emulator.rivetsData.inputController.processGamepad();
        emulator.rivetsData.inputController.updateControls();
    }

    processPrintStatement(text) {
        console.log(text);

        if (text.includes('globalOnscreenKeyboard'))
        {
            if (text == 'globalOnscreenKeyboard 0')
            {
                this.onscreenKeyboard = false;
            }
            else
            {
                this.onscreenKeyboard = true;
            }
        }

        if (text.includes('Mouse speed'))
        {
            const floatNumber = parseFloat(text.substr(text.indexOf('speed')+6));
            let percent = (floatNumber*100).toFixed(0);
            let newText = 'Mouse Sensitivity ' + percent + '%';
            
            //showToast doesn't work with weird characters
            window.showToast(newText);
            emulator.showToast(percent + ' percent');
        }

        if (text.includes('Emulation speed'))
        {
            let percent = text;
            percent = percent.substr(percent.indexOf('(')+1);
            percent = percent.substr(0,percent.indexOf('%'));

            //showToast doesn't work with weird characters
            window.showToast(percent + ' percent');
            emulator.showToast(percent + ' percent');
        }

        //they tried to load an .img file that turned out to be a floppy disk
        if (text.includes('detected floppy disk'))
        {
            if (this.rivetsData.dblistDisks.length == 0 && !this.rivetsData.settings.DEFAULTIMG)
            {
                //this means they don't have a hard disk
                emulator.base_name = 'mydisk';
                emulator.rivetsData.initialInstallation = true;
            }
            else
            {
                //fall back to using their hard drive
                emulator.base_name = 'mydisk';
                emulator.hardDiskFallbackFromFloppy = true;
            }
        }

        //we detected a floppy disk
        if (text.includes('floppy disk mounted'))
        {
            setTimeout(() => {
                if (emulator.rivetsData.initialInstallation)
                {
                    emulator.sendDosCommands(
                        'imgmake \"' + this.base_name + ".img\" -t " + this.initialHardDrive + "\n" +
                        'imgmount c \"' + this.base_name + ".img\na:\n");
                }
                else if (emulator.hardDiskFallbackFromFloppy)
                {
                    //if they already have a hard disk we load it
                    //currently does not support this.rivetsData.settings.DEFAULTIMG + dragging .img floppy
                    if (this.rivetsData.dblistDisks.length > 0)
                    {
                        this.loadFromDatabase(SaveTypes.Disk);
                    }
                }
                else
                {
                    emulator.sendDosCommands("a:\n");
                }
                emulator.rivetsData.floppyMounted = true;
            }, 
            
            //TODO this is a hack
            //dos commands should queue up rather
            //than overwrite eachother
            500);
        }



        //this means we detected the windows cd
        if (text.includes("iso mounted root file: WIN98") || text.includes("iso mounted root file: WIN95"))
        {
            //auto start the setup process - only do this once
            if (!emulator.ranWindowsSetup)
            {
                emulator.ranWindowsSetup = true;
                setTimeout(() => {
                    emulator.rivetsData.initialInstallation = true;
                    emulator.sendDosCommands("d:setup.exe\n");
                }, 50);

                //set cpu to max during windows installation
                setTimeout(() => {
                    emulator.updateCpuNeil('cycles=max');
                }, 100);
            }
        }

        if (text.includes('windows not found') || text.includes('found noboot.txt'))
        {
            //if we don't detect a windows installation just send
            //them to the C drive
            setTimeout(() => {

                let dosCommands = "c:\n";

                //if we found a DOSWASMX.BAT we run it
                if (emulator.doswasmxBatFound)
                {
                    dosCommands += 'doswasmx.bat\n'
                }

                //add any additional commands appended based on the rom file
                dosCommands += emulator.winNotFoundCommands;

                //send it to the dos shell
                emulator.sendDosCommands(dosCommands);

                //clear it for next time
                emulator.winNotFoundCommands = '';
            }, 50);
        }

        if (text.includes('Parsing command line: d:setup.exe'))
        {
            //a bunch of hacks to get it to dismiss the install
            //warnings for win95rtm, win95osr2, and win98se
            if (emulator.rivetsData.initialInstallation)
            {
                setTimeout(() => {
                    emulator.sendKey(52); //enter
                }, 1000); 
                setTimeout(() => {
                    emulator.sendKey(49); //escape
                }, 3000);
                setTimeout(() => {
                    emulator.sendKey(52); //enter
                }, 3100);
            }
        }

        if (text.includes('Plug & Play OS reports itself inactive'))
        {
            //this is hack during windows 95 installation 
            //where it doesnt detect one of the restarts
            if (emulator.rivetsData.initialInstallation && !emulator.win95InstallationFix)
            {
                console.log('windows95 fix');
                emulator.win95InstallationFix = true;
                setTimeout(() => {
                    emulator.updateAutoexecAdditional("boot c:\n");
                    // emulator.saveDrive();    
                }, 100);
            }
        }

        if (text.includes('drive mounted C file: DOSWASMX.BAT'))
        {
            emulator.doswasmxBatFound = true;
        }

        if (text.includes('x =='))
        {
            if (text.includes('x == 2'))
            {
                //this means we are booting into windows
                emulator.rivetsData.isDosMode = false;
            }            
            else
            {
                if (text.includes('x == 0'))
                {
                    //this means we explicitly selected shutdown so go to DOS
                }
                else
                {
                    //otherwise they probably picked restart
                    //so send them back to windows
                    setTimeout(() => {
                        emulator.updateAutoexecAdditional("boot c:\n");
                    }, 100);
                }

                //we are back to the dos shell
                emulator.rivetsData.isoMounted = false;
                emulator.rivetsData.floppyMounted = false;
                emulator.rivetsData.isDosMode = true;
            }
        }

        if (text.includes('iso drive mounted'))
        {
            //we mounted a cd
            emulator.rivetsData.isoMounted = true;
        }

        //emulator has started event
        if (text.includes('DEBUG_ShowMsg: pixratio 1.000')
            && emulator.loadSavestateAfterBoot) {
            console.log('detected windows started');
            emulator.loadSavestateAfterBoot = false;
        }

        //this means its done importing
        if (text.includes('echo Import Finished'))
        {
            setTimeout(() => {
                Module._neil_clear_autoexec();
            }, 500);
        }
    }

    

    async initModule(){
        emulator.initCount++;
        emulator.finishInitialization();
        console.log('module initialized');
    }

    //need to wait for both indexedDB and wasm runtime
    finishInitialization()
    {
        if (emulator.initCount == 2)
        {
            emulator.rivetsData.moduleInitializing = false;
            emulator.rivetsData.message = '';

            this.loading = false;

        }        
    }

    //awful spaghetti code needs major refactoring!
    async LoadEmulator(byteArray){
        console.log('LoadEmulator');


        if (byteArray && byteArray.length)
        {
            this.rom_size = byteArray.length;
        }

        if (this.iso_loaded == false)
        {
            if (!this.noIso)
            {
                if (this.rom_name.toLocaleLowerCase().endsWith('.img'))
                {
                    Module.FS.writeFile('/' + this.base_name + '.img',byteArray,{canOwn:true});
                }
                else
                {
                    if (this.singleFileUpload)
                        Module.FS.writeFile('/uploaded/' + emulator.rom_name,byteArray);
                    else
                    {
                        Module.FS.writeFile('/' + emulator.rom_name,byteArray);
                    }
                }
            }

            this.iso_loaded = true;



            if (this.rom_name.toLocaleLowerCase().endsWith('.img'))
            {
                //we prioritize drag/dropping an img
                //then we skip loading img
                this.img_loaded = true;
                this.noIso = true;
                this.LoadEmulator();
            }
            else if (this.rivetsData.initialInstallation || !this.rivetsData.loggedIn)
            {

                if (this.rivetsData.settings.DEFAULTIMG)
                {
                    this.load_file(this.rivetsData.settings.DEFAULTIMG);
                }
                else if (this.rivetsData.dblistDisks.length == 0)
                {
                    //this means it is their initial windows installation
                    this.img_loaded = true;
                    this.rivetsData.initialInstallation = true;
                    this.LoadEmulator();
                }
                else
                {
                    //load their disk
                    this.loadFromDatabase(SaveTypes.Disk);
                }

            }
            else
            {
                this.load_file(this.base_url + this.base_name + '.img');
            }

            return;

        }
        if (this.img_loaded == false)
        {
            Module.FS.writeFile('/' + this.base_name + '.img',byteArray,{canOwn:true});
            byteArray = null;

            this.img_loaded = true;
        }

        //write font file
        let response = await fetch('main.ttf');
        if (!response.ok) throw new Error('main.ttf HTTP ' + response.status);
        let responseBytes = new Uint8Array(await response.arrayBuffer());
        console.log('main.ttf',responseBytes.length);
        Module.FS.writeFile('/res/arial.ttf',responseBytes);


        //write dosbox.conf
        var rando = Math.floor(Math.random() * Math.floor(100000));
        let file = './dosbox-x-for-web.conf?v=' + rando;
        response = await fetch(file);
        if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
        let responseText = await response.text();
        console.log(file,responseText.length);


        let multiFileScript = '';
        if (this.multiFileMode)
        {
            //we want to copy the files to the C drive
            multiFileScript = 
                'mount e .\r\n' +
                'xcopy e:\\uploaded\\*.* c:\\uploaded /I /E\r\nmount -u e\r\n';
            if (this.noIso && this.isoName)
            {
                multiFileScript += 'imgmount d \"' + this.isoName + '\"\r\n';
            }
        }

        if (this.configuration.startupScript)
        {
            multiFileScript += this.configuration.startupScript.replace(/;/g, '\r\n');
        }

        if (this.rivetsData.initialInstallation)
        {
            if (this.rom_name.toLocaleLowerCase().endsWith('.iso'))
            {
                responseText = responseText.replace('[autoexec]',
                    '[autoexec]\r\nimgmount d \"' + this.rom_name +
                    '\"\r\nECHO Initial Install\r\n' + 
                    'imgmake \"' + this.base_name + ".img\" -t " + this.initialHardDrive + "\r\n" +
                    'imgmount c \"' + this.base_name + ".img\"\r\nd:\r\n");
            }
            else if (this.hasBinCue)
            {
                responseText = responseText.replace('[autoexec]',
                    '[autoexec]\r\nimgmount d \"' + this.cueFile + '\"\r\n' +
                    '\"\r\nECHO Initial Install\r\n' + 
                    'imgmake \"' + this.base_name + ".img\" -t " + this.initialHardDrive + "\r\n" +
                    'imgmount c \"' + this.base_name + ".img\"\r\nd:\r\n");
            }
            else if (this.rom_name.toLocaleLowerCase().endsWith('.img'))
            {
                responseText = responseText.replace('[autoexec]',
                    '[autoexec]\r\nimgmount c \"' + this.rom_name + '\"\r\n' +
                    'c:\r\n' +
                    'boot c:');
            }
            else if (this.rom_name.toLocaleLowerCase().endsWith('.zip') ||
                     this.rom_name.toLocaleLowerCase().endsWith('.7z'))
            {
                let sanitized = this.sanitizeName(this.rom_name);

                // we want to always copy to the C drive so that 
                // Save Drive will save our changes 
                responseText = responseText.replace('[autoexec]',
                    '[autoexec]\r\nmount d \"' + this.rom_name + '\"\r\n' +
                    'imgmake \"' + this.base_name + ".img\" -t " + this.initialHardDrive + "\r\n" +
                    'imgmount c \"' + this.base_name + ".img\"\r\n" +
                    'XCOPY D:\ C:\\' + sanitized + ' /I /E\r\nmount -u d\r\n' +
                    'c:\r\ncd ' + sanitized + '\r\n');

                if (this.configuration.startupScript)
                {
                    responseText += this.configuration.startupScript.replace(/;/g, '\r\n');
                }
            }
            else
            {
                responseText = responseText.replace('[autoexec]',
                    '[autoexec]\r\n' +
                    'imgmake \"' + this.base_name + ".img\" -t " + this.initialHardDrive + "\r\n" +
                    'imgmount c \"' + this.base_name + ".img\r\n" +
                    'mount e .\r\n' +
                    'e:\r\ncd uploaded\r\n'
                    //the reason we don't want to copy to the c drive on initial install
                    //is because the copy operation is super slow
                    //'xcopy e:\\uploaded\\*.* c:\\uploaded /I /E\r\nmount -u e\r\nc:\r\ncd uploaded\r\n'
                    );
            }
        }
        else if (this.noIso)
        {
            responseText = responseText.replace('[autoexec]',
                '[autoexec]\r\nimgmount c \"' + this.base_name +
                '.img\"\r\n' + multiFileScript + 'boot c:');
        }
        else if (this.rom_name.toLocaleLowerCase().endsWith('.iso'))
        {
            responseText = responseText.replace('[autoexec]',
                '[autoexec]\r\nimgmount c \"' + this.base_name +
                '.img\"\r\nimgmount d \"' + this.base_name +
                '.iso\"\r\n' + multiFileScript + 'boot c:');
        }
        else if (this.rom_name.toLocaleLowerCase().endsWith('.zip') || 
                 this.rom_name.toLocaleLowerCase().endsWith('.7z'))
        {
            let sanitized = this.sanitizeName(this.rom_name);

            responseText = responseText.replace('[autoexec]',
                '[autoexec]\r\nimgmount c \"' + this.base_name +
                '.img\"\r\nmount d \"' + this.rom_name +
                '\"\r\nXCOPY D:\ C:\\' + sanitized + ' /I /E\r\n' +
                'mount -u d\r\n' + multiFileScript + 'boot c:');
            this.winNotFoundCommands = 'cd ' + sanitized + '\r\n';
        }
        else
        {
            //if it's a single unremarkable file we just copy it to C:
            if (this.singleFileUpload)
            {
                multiFileScript = 
                    'mount e .\r\n' +
                    'xcopy e:\\uploaded\\*.* c:\\uploaded /I /E\r\nmount -u e\r\n';
            }

            //as a last resort we always atleast try to boot into windows
            responseText = responseText.replace('[autoexec]',
                '[autoexec]\r\nimgmount c \"' + this.base_name +
                '.img\"\r\n' + multiFileScript + 'boot c:');
        }

        //ram override
        responseText = responseText.replace("memsize=32","memsize=" + this.ram);

        //dos version override
        responseText = responseText.replace("ver=7.1","ver=" + this.dosVersion);

        //cpu override
        responseText = responseText.replace("cycles=auto","cycles=" + this.rivetsData.cpu);
        
        // console.log(responseText);
		Module.FS.writeFile('dosbox.conf',responseText);

        this.WriteConfigFile();

        this.updateAutoexecAdditional = Module.cwrap('neil_update_autoexec_additional', null, ['string']);
        this.showToast = Module.cwrap('neil_show_toast', null, ['string']);
        this.sendKey = Module.cwrap('neil_send_key', null, ['number']);
        this.updateCpuNeil = Module.cwrap('neil_update_cpu', null, ['string']);
        this.changeIso = Module.cwrap('neil_change_iso', null, ['string']);
        this.changeFloppyDisk = Module.cwrap('neil_change_floppy', null, ['string']);
        this.loadFloppyDisk = Module.cwrap('neil_load_floppy', null, ['string']);
        this.sendDosCommands = Module.cwrap('neil_send_dos_commands', null, ['string']);
        this.sendMouseMovement = Module.cwrap('neil_send_mouse_movement', null, ['number','number']);
        this.sendDosControls = Module.cwrap('neil_send_dos_controls', null, 
            ['string','string','string','array','number','string','string']); //arrays are always unsigned byte arrays

        if (window.SuikoBoot) window.SuikoBoot.bootStarting();
        if (window.SuikoLang) window.SuikoLang.patchLanguage(this.base_name);
        if (window.SuikoDemo) await window.SuikoDemo.patchDemoMenu(this.base_name);
        if (window.SuikoProbe) await window.SuikoProbe.patch(this.base_name);
        if (window.SuikoSave) await window.SuikoSave.injectSaveData(this.base_name);

        Module.callMain();
        this.configureEmulator();
        this.findSavestateInDatabase();
        this.rivetsData.beforeEmulatorStarted = false;

        if (window.SuikoSave) window.SuikoSave.startAutoSave(this.base_name);
        
    }

    sanitizeName(name){
        
        //get rid of the extension
        if (name.includes('.'))
        {
            name = name.substr(0,name.lastIndexOf('.'))
        }

        //get rid of non alphanumeric and make it uppercase
        name = name.replace(/[^0-9a-z]/gi, '').toLocaleUpperCase();

        //trim
        if (name.length > 6)
        {
            name = name.substr(0,6);
        }
        else if (name.length<3) // as long as its atleast 3 long we leave it
        {
            //fill in the gaps with random numbers
            var rando = Math.floor(Math.random() * Math.floor(100000));
            name += rando;
            if (name.length > 6) name = name.substr(0,6);
        }

        return name;
    }

    readRomProp(key){
        let myselect = document.getElementById('romselect');
        try
        {
            return myselect.options[myselect.selectedIndex].attributes[key].value;
        }
        catch(err)
        {
            return '';
        }
    }

    extractRomName(name){
        if (name.includes('/'))
        {
            name = name.substr(name.lastIndexOf('/')+1);
        }

        return name;
    }

    async loadRom(noIso) {
        
        this.Run();
        

        if (noIso)
        {
            this.noIso = true;
            this.LoadEmulator();
        }
        else
        {
            let romurl = this.readRomProp("value");
            let startupScript = this.readRomProp("startupScript");
            let cpu = this.readRomProp("cpu");
            let ram = this.readRomProp("ram");
            let harddrive = this.readRomProp("harddrive");

    
            if (startupScript) this.configuration.startupScript = startupScript;
            if (cpu) this.rivetsData.cpu = cpu;
            if (ram) this.ram = ram;
            if (harddrive) this.initialHardDrive = harddrive;
    
            console.log(this.configuration);

            this.rom_name = this.extractRomName(romurl);

            if (romurl.toLocaleLowerCase().startsWith('http'))
            {
                this.base_url = romurl.substr(0, romurl.lastIndexOf('/')+1);
            }

            this.extractBaseName();

            this.load_file(romurl);
        }
    }

    async initAudio() {

        if (!this.audioInited)
        {
            this.audioInited = true;
            this.audioContext = new AudioContext({
                latencyHint: 'interactive',
                sampleRate: 48000,
            });
            this.gainNode = this.audioContext.createGain();
            this.gainNode.gain.value = 1;
            this.gainNode.connect(this.audioContext.destination);
    
            //point at where the emulator is storing the audio buffer
            this.audioBufferResampled = new Int16Array(Module.HEAP16.buffer,Module._neilGetSoundBufferResampledAddress(),64000);
    
            this.audioWritePosition = 0;
            this.audioReadPosition = 0;
            this.audioBackOffCounter = 0;
            this.audioLagMin = AUDIO_RING_SIZE;
            this.audioLagCount = 0;
            this.audioFadePosition = -1;
    
    
            this.pcmPlayer = this.audioContext.createScriptProcessor(AUDIOBUFFSIZE, 2, 2);
            this.pcmPlayer.onaudioprocess = this.AudioProcessRecurring.bind(this);
            this.pcmPlayer.connect(this.gainNode);
        }

    }

	//this method keeps getting called when it needs more audio
    //data to play so we just keep streaming it from the emulator
    AudioProcessRecurring(audioProcessingEvent){

        if (this.beforeEmulatorStarted)
        {
            return;
        }

        if (this.autoKeyboard)
        {
            this.tickAutoKeyboard();
        }

        let heaplength = Module.HEAPU8.length;
        if (this.lastHeapLength != heaplength)
        {
            console.log('recreating audio buffer');
            this.audioBufferResampled = new Int16Array(Module.HEAP16.buffer,Module._neilGetSoundBufferResampledAddress(),64000);
            this.lastHeapLength = heaplength;
        }

        var sampleRate = audioProcessingEvent.outputBuffer.sampleRate;
        let outputBuffer = audioProcessingEvent.outputBuffer;
        let outputData1 = outputBuffer.getChannelData(0);
        let outputData2 = outputBuffer.getChannelData(1);

        this.audioWritePosition = Module._neilGetAudioWritePosition();


        //the bytes are arranged L,R,L,R,etc.... for each speaker
        for (let sample = 0; sample < AUDIOBUFFSIZE; sample++) {

            if (this.audioWritePosition != this.audioReadPosition) {
                outputData1[sample] = (this.audioBufferResampled[this.audioReadPosition] / 32768);
                outputData2[sample] = (this.audioBufferResampled[this.audioReadPosition + 1] / 32768);

                this.audioReadPosition += 2;

                //wrap back around within the ring buffer
                if (this.audioReadPosition == 64000) {
                    this.audioReadPosition = 0;
                }
            }
            else {
                //if there's nothing to play then just play silence
                outputData1[sample] = 0;
                outputData2[sample] = 0;
            }

        }

        if (this.audioFadePosition >= 0) {
            this.crossfadeAudio(outputData1, outputData2);
        }

        this.catchUpAudio();
    }

    crossfadeAudio(outputData1, outputData2) {
        let position = this.audioFadePosition;
        this.audioFadePosition = -1;

        for (let sample = 0; sample < AUDIO_FADE_FRAMES; sample++) {
            let mix = sample / AUDIO_FADE_FRAMES;
            outputData1[sample] = outputData1[sample] * mix + (this.audioBufferResampled[position] / 32768) * (1 - mix);
            outputData2[sample] = outputData2[sample] * mix + (this.audioBufferResampled[position + 1] / 32768) * (1 - mix);
            position = (position + 2) % AUDIO_RING_SIZE;
        }
    }

    catchUpAudio() {
        let lag = (this.audioWritePosition - this.audioReadPosition + AUDIO_RING_SIZE) % AUDIO_RING_SIZE;
        this.audioLagMin = Math.min(this.audioLagMin, lag);

        if (++this.audioLagCount < AUDIO_LAG_WINDOW) return;

        if (this.audioLagMin > AUDIO_LAG_LIMIT) {
            this.audioFadePosition = this.audioReadPosition;
            this.audioReadPosition = (this.audioReadPosition + this.audioLagMin - AUDIO_LAG_TARGET) % AUDIO_RING_SIZE;
        }
        this.audioLagMin = AUDIO_RING_SIZE;
        this.audioLagCount = 0;
    }

    extractBaseName(){
        try
        {
            this.base_name = this.rom_name.substr(0,this.rom_name.lastIndexOf('.'));
        }
        catch{
            this.base_name = 'blank';
        }
    }

    async load_file(path) {

        console.log('loading ' + path);
        emulator.load_url_request(path);
    }

    load_url_request(path){

        //check cache
        let cleanPath = path.substr(path.lastIndexOf('/')+1);
        if (cleanPath.endsWith('.img'))
        {
            let baseImageName = cleanPath.replace(".img",".baseimage");
            if (emulator.dblistBaseImages.includes(baseImageName))
            {
                emulator.loadFromDatabase(SaveTypes.BaseImage);
                return;
            }
        }
        if (cleanPath.endsWith('.iso'))
        {
            if (emulator.dblistIsos.includes(cleanPath))
            {
                emulator.loadFromDatabase(SaveTypes.ISO);
                return;
            }
        }
        if (cleanPath.endsWith('.zip'))
        {
            if (!emulator.rivetsData.settings.DEFAULTIMG)
            {
                emulator.rivetsData.initialInstallation = true;
            }
        }

        this.rivetsData.showProgress = true;

        var req = new XMLHttpRequest();
        req.open("GET", path);
        req.overrideMimeType("text/plain; charset=x-user-defined");
        const fail = (reason) => {
            console.error('error loading ' + path, reason);
            if (window.SuikoBoot) window.SuikoBoot.loadFailed();
        };
        req.onerror = () => fail('network error');
        req.responseType = "arraybuffer";

        req.onload = function (e) {
            console.log('request loaded',e,req);
            var arrayBuffer = req.response; // Note: not oReq.responseText
            try{
                if (req.status !== 200)
                {
                    fail('HTTP ' + req.status);
                }
                else if (arrayBuffer) {
                    var byteArray = new Uint8Array(arrayBuffer);
                    if (byteArray[0] === 0x1f && byteArray[1] === 0x8b) {
                        const ds = new DecompressionStream('gzip');
                        new Response(new Blob([byteArray]).stream().pipeThrough(ds)).arrayBuffer()
                            .then(buf => emulator.LoadEmulator(new Uint8Array(buf)))
                            .catch(fail);
                    } else {
                        emulator.LoadEmulator(byteArray).catch(fail);
                    }
                }
                else{
                    fail('empty response');
                }
            }
            catch(error){
                fail(error);
            }
        };

        req.send();
    }

    
    newRom(){
        location.reload();
    }

    onError(message){
        console.log('error triggered',event);
        if (
            !message.includes('user has exited the lock')
            )
        {
            this.rivetsData.lblError = message;
        }
    }

    //prevent dropdown from popping up from keyboard events
    fullscreen() {
        let el = document.getElementById('canvasDiv');

        if (el.webkitRequestFullScreen) {
            el.webkitRequestFullScreen();
        }
        else {
            el.mozRequestFullScreen();
        }
    }

    mouseDecreaseSpeed(){
        Module._neil_decrease_mouse_sensitivity();
    }

    mouseIncreaseSpeed(){
        Module._neil_increase_mouse_sensitivity();
    }

    speedUp(){
        Module._neilSpeedUp();
    }

    slowDown(){
        Module._neilSlowDown();
    }

    resizeCanvas(){
    }

    readFromLocalStorage(localStorageName, name){
        if (localStorage.getItem(localStorageName))
        {
            if (localStorage.getItem(localStorageName)=="true")
                this[name] = true;
            else if (localStorage.getItem(localStorageName)=="false")
                this[name] = false;
            else
                this[name] = localStorage.getItem(localStorageName);
        }
    }

    writeToLocalStorage(localStorageName, name){

        if (typeof(this[name]) == 'boolean')
        {
            if (this[name])
                localStorage.setItem(localStorageName, 'true');
            else        
                localStorage.setItem(localStorageName, 'false');
        }
        else
        {
            localStorage.setItem(localStorageName, this[name]);
        }

    }

    retrieveSettings(){
        this.readFromLocalStorage('doswasmx-ram','ram');
        this.readFromLocalStorage('doswasmx-initialhd','initialHardDrive');
        this.readFromLocalStorage('doswasmx-dosversion','dosVersion');
    }

    saveOptions(){
        this.ram = this.rivetsData.ramTemp;
        this.initialHardDrive = this.rivetsData.initialHardDriveTemp;
        this.dosVersion = this.rivetsData.dosVersionTemp;

        this.writeToLocalStorage('doswasmx-ram','ram');
        this.writeToLocalStorage('doswasmx-initialhd','initialHardDrive');
        this.writeToLocalStorage('doswasmx-dosversion','dosVersion');
    }

    createDB() {
        let ready = false;
        const done = () => {
            if (ready) return;
            ready = true;
            setTimeout(() => {
                emulator.initCount++;
                emulator.finishInitialization();
            }, 0);
        };
        const fail = (reason) => {
            console.log('error reading keys', reason);
            done();
        };

        try {
            if (window["indexedDB"]==undefined){
                fail('indexedDB not available');
                return;
            }

            var request = indexedDB.open('DOSWASMXDB');
            request.onupgradeneeded = function (ev) {
                console.log('upgrade needed');
                let db = ev.target.result;
                let objectStore = db.createObjectStore('DOSWASMXSTATES', { autoIncrement: true });
                objectStore.transaction.oncomplete = function (event) {
                    console.log('db created');
                };
            }
            request.onerror = () => fail(request.error);

            request.onsuccess = function (ev) {
                try {
                    var db = ev.target.result;
                    var transaction = db.transaction("DOSWASMXSTATES", "readwrite");
                    transaction.onabort = () => fail(transaction.error);
                    var romStore = transaction.objectStore("DOSWASMXSTATES");
                    //rewrote using cursor instead of getAllKeys
                    //for compatibility with MS EDGE
                    var keys = romStore.openCursor();
                    keys.onerror = () => fail(keys.error);
                    keys.onsuccess = function (ev) {
                        try {
                            var cursor = ev.target.result;
                            if (cursor) {
                                let rom = cursor.key.toString();
                                if (rom.endsWith('.savestate'))
                                {
                                    emulator.dblistSavestates.push(rom);
                                }
                                if (rom.endsWith('.disk'))
                                {
                                    emulator.rivetsData.dblistDisks.push(rom);
                                }
                                if (rom.endsWith('.iso'))
                                {
                                    emulator.dblistIsos.push(rom);
                                }
                                if (rom.endsWith('.baseimage'))
                                {
                                    emulator.dblistBaseImages.push(rom);
                                }
                                cursor.continue();
                            }
                            else {
                                done();
                            }
                        } catch (error) {
                            fail(error);
                        }
                    }
                } catch (error) {
                    fail(error);
                }
            }
        } catch (error) {
            fail(error);
        }
    }

    findSavestateInDatabase() {

        let imgKey = emulator.base_name;
        if (!emulator.rivetsData.loggedIn) imgKey = 'win95';
        imgKey += + '.savestate';

        emulator.dblistSavestates.forEach(save => {
            if (save == imgKey)
            {
                console.log('found savestate in indexedDB');
                emulator.rivetsData.noLocalSave = false;
            }
        });
    }

    
    /**
     * Description
     * @param {any} data
     * @param {SaveTypes} saveType
     * @returns {any}
     */
    saveToDatabase(data, saveType) {

        if (!window["indexedDB"]==undefined){
            console.log('indexedDB not available');
            return;
        }
        
        console.log('save to database called: ', data.length);

        var request = indexedDB.open('DOSWASMXDB');
        request.onsuccess = function (ev) {
            var db = ev.target.result;
            var transaction = db.transaction("DOSWASMXSTATES", "readwrite");
            var romStore = transaction.objectStore("DOSWASMXSTATES");
            let imgKey = emulator.base_name;
            if (!emulator.rivetsData.loggedIn) imgKey = 'win95';

            if (saveType == SaveTypes.Savestate)
            {
                imgKey = imgKey + '.savestate';
            }
            if (saveType == SaveTypes.Disk)
            {
                imgKey = imgKey + '.disk';
            }
            if (saveType == SaveTypes.ISO)
            {
                imgKey = imgKey + '.iso';
            }
            if (saveType == SaveTypes.BaseImage)
            {
                imgKey = imgKey + '.baseimage'
            }

            var addRequest = romStore.put(data, imgKey);
            addRequest.onsuccess = function (event) {
                console.log('data onsuccess');
                //these take a long time so we want to let the user know
                if (saveType != SaveTypes.Savestate)
                {
                    window.showToast('Please Wait...');   
                }
            };
            addRequest.onerror = function (event) {
                window.showToast('Error Saving Data');
                console.log('error adding data');
                console.log(event);
            };
            transaction.oncomplete = function(event) {
                console.log('transaction completed');
                if (saveType == SaveTypes.Savestate)
                {
                    emulator.showToast("State Saved")
                    window.showToast('State Saved');
                }
                if (saveType == SaveTypes.Disk)
                {
                    emulator.showToast("Hard Drive Saved")
                    window.showToast('Hard Drive Saved');
                }
                if (saveType == SaveTypes.BaseImage)
                {
                    emulator.showToast("Base Image Saved")
                    window.showToast('Base Image Saved');
                }
                if (saveType == SaveTypes.ISO)
                {
                    emulator.showToast("ISO Saved")
                    window.showToast('ISO Saved');
                }
            }
        }
    }


    /**
     * Description
     * @param {SaveTypes} saveType
     * @returns {any}
     */
    loadFromDatabase(saveType) {

        var request = indexedDB.open('DOSWASMXDB');
        request.onsuccess = function (ev) {
            var db = ev.target.result;
            var romStore = db.transaction("DOSWASMXSTATES", "readwrite").objectStore("DOSWASMXSTATES");
            let imgKey = emulator.base_name;
            if (!emulator.rivetsData.loggedIn) imgKey = 'win95';

            if (saveType == SaveTypes.Savestate)
            {
                imgKey = imgKey + '.savestate';
            }
            if (saveType == SaveTypes.Disk)
            {
                imgKey = imgKey + '.disk';
            }
            if (saveType == SaveTypes.ISO)
            {
                imgKey = imgKey + '.iso';
            }
            if (saveType == SaveTypes.BaseImage)
            {
                imgKey = imgKey + '.baseimage';
            }


            var rom = romStore.get(imgKey);
            rom.onsuccess = function (event) {
                if (saveType == SaveTypes.Savestate)
                {
                    let byteArray = rom.result; //Uint8Array
                    Module.writeFile('/save/1.sav',byteArray);
                    Module._neil_unserialize();
                }
                if (saveType == SaveTypes.Disk)
                {
                    if (emulator.hardDiskFallbackFromFloppy)
                    {
                        let byteArray = rom.result; //Uint8Array
                        let imgName = '/' + emulator.base_name + '.img';
                        Module.FS.writeFile(imgName,byteArray);
                        emulator.sendDosCommands('imgmount c \"' + emulator.base_name + ".img\na:\n");
                    }
                    else if (!emulator.rivetsData.loggedIn)
                    {
                        let byteArray = rom.result; //Uint8Array
                        let imgName = '/' + emulator.base_name + '.img';
                        Module.FS.writeFile(imgName,byteArray);
                        console.log('loaded drive from db: ' + imgName);
                        emulator.img_loaded = true;
                        emulator.LoadEmulator();
                    }
                    else
                    {
                        //TODO - if we are logged in then this is the
                        //base image so we need to apply the diff drive
                    }
                }
                if (saveType == SaveTypes.ISO || saveType == SaveTypes.BaseImage)
                {
                    let byteArray = rom.result; //Uint8Array
                    emulator.LoadEmulator(byteArray);
                }
            };
            rom.onerror = function (event) {
                window.showToast('error getting rom from store');
            }
        }
        request.onerror = function (ev) {
            window.showToast('error loading from db')
        }

    }

    WriteConfigFile()
    {
        let configString = "";

        configString += "0\r\n"; // currently not used in c++
        configString += "0\r\n"; // currently not used in c++
        configString += "0\r\n"; // currently not used in c++
        configString += "0\r\n"; // currently not used in c++
        configString += "0\r\n"; // currently not used in c++
        configString += "0\r\n"; // currently not used in c++
        configString += this.rivetsData.mobileMode ? '1\r\n' : '0\r\n';

        FS.writeFile('config.txt',configString);
    }


    toggleOnscreenKeyboard(){
        Module._neil_toggle_onscreenkeyboard();
    }

    toggleFPS(){
        Module._neil_toggle_fps();
    }

    //when it returns from emscripten
    SaveStateEvent()
    {
        console.log('js savestate event');
        let compressed = Module.FS.readFile('/save/1.sav'); //this is a Uint8Array
        
        emulator.saveToDatabase(compressed, SaveTypes.Savestate);
    }

    async saveHardDriveDiffs(){

        this.showToast('Save Hard Drive Diffs Not Supported');
    }

    exitToDos(){
        Module._neil_exit_to_dos();
    }

    togglePause(){
        Module._neil_toggle_pause();
    }

    updateCPU(value){
        this.rivetsData.cpu = value;
        if (value == 'auto')
        {
            this.updateCpuNeil('cycles=auto');
        }
        else if (value == 'max')
        {
            this.updateCpuNeil('cycles=max');
        }
        else
        {
            this.updateCpuNeil('cycles=fixed ' + value);
        }
    }

    //used to automate keyboard buttons on a timer (useful for certain games)
    tickAutoKeyboard(){
        this.autoKeyboardTimer--;
        if (this.autoKeyboardTimer==0)
        {
            this.showToast("Autokeyboard...")
            
            this.sendKey(48) //F12

            setTimeout(() => {
                emulator.sendKey(52); //enter
            }, 600);

            setTimeout(() => {
                emulator.sendKey(52); //enter
            }, 3000);

            this.autoKeyboardTimer = this.autoKeyboardInterval;
        }
    }

    HandleMessage(name, props)
	{
        // console.log('handlemessage', name, props)
		if (name=='neil-resolution-changed')
		{
            console.log('ems: received neil-resolution-changed', props)
			this.frameWidth = props.width;
			this.frameHeight = props.height;
			// this.rgbSource = new Uint8Array(this.frameWidth * this.frameHeight * 3); 
			this.rgbaDestination = new Uint8ClampedArray(this.frameWidth * this.frameHeight * 4); 
			this.canvas.width = this.frameWidth;
			this.canvas.height = this.frameHeight;

            if (this.rivetsData.mobileMode)
            {
                this.resizeCanvas();
            }
			return;
		}
		if (name=='neil-update-frame')
		{
            let rgbSource = new Uint8Array(
                Module.HEAPU8.buffer,props.pointer, this.frameWidth * this.frameHeight * 4);

			emulator.updateCanvas(rgbSource);
			return;
		}
		// console.log(name, props);
	}

    Run()
	{
        //create some directories we will need
        Module.FS.mkdir('/uploaded');
        Module.FS.mkdir('/res');
        Module.FS.mkdir('/save');

		this.initAudio();

        //canvas capture event
        if (!this.rivetsData.mobileMode)
        {
            document.getElementById('canvas').addEventListener("click", this.canvasClick.bind(this));
        }
	}

    sleepHandler(e) {
        const data = e.data;
        if (data?.name === "ws-sync-sleep" && data.props.sessionId === "123") {
			postMessage({ name: "wc-sync-sleep", props: data.props }, "*");
        }
    };

    updateCanvas(rgbSource)
	{
        this.rgbaDestination.set(rgbSource);
        const pixels = new Uint32Array(this.rgbaDestination.buffer);
        for (let i = 0; i < pixels.length; i++) pixels[i] |= 0xff000000;

        emulator.ctx.putImageData(new ImageData(this.rgbaDestination, this.frameWidth, this.frameHeight), 0, 0);
	}

	canvasClick(){
        let isPointerCurrentlyLocked = document.pointerLockElement;
        if (!isPointerCurrentlyLocked)
            this.captureMouse();
    }

    captureMouse(){
        let canvas = document.getElementById('canvas');

        //mouse capture
        canvas.requestPointerLock = canvas.requestPointerLock ||
        canvas.mozRequestPointerLock;

        canvas.requestPointerLock()
    }

    setupInputController(){
        this.rivetsData.inputController = new InputController();
    }
}


let emulator = new SuikoEmulator();
window["myApp"] = emulator; //so that I can reference from EM_ASM

// window["Module"] = {
//     onRuntimeInitialized: emulator.initModule,
//     canvas: document.getElementById('canvas'),
//     print: (text) => emulator.processPrintStatement(text),
//     // printErr: (text) => emulator.print(text)
// }

let rando2 = Math.floor(Math.random() * 100000);
let script2 = document.createElement('script');
script2.src = 'input_controller.js?v=' + rando2;
document.getElementsByTagName('head')[0].appendChild(script2);




window.onerror = function(message) {
    console.log('window.onerror',message);
    emulator.onError(message);
}

window.onunhandledrejection = function(error) {
    console.log('window.onunhandledrejection',error);
    emulator.onError(error.reason.message);
}
  

window["Module"] = {
    onRuntimeInitialized: emulator.initModule,
    print: (text) => emulator.processPrintStatement(text),
}

//sleep module
window.addEventListener("message", emulator.sleepHandler, { passive: true });