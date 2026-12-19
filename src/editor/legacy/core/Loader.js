import * as THREE from 'three';

import { TGALoader } from 'three/addons/loaders/TGALoader.js';

import { AddObjectCommand } from './commands/AddObjectCommand.js';

import { LoaderUtils } from './LoaderUtils.js';

import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';

function Loader( editor ) {

	const scope = this;
	let ifcRuntimePromise = null;

	this.texturePath = '';

	this.loadItemList = function ( items ) {

		LoaderUtils.getFilesFromItemList( items, function ( files, filesMap ) {

			scope.loadFiles( files, filesMap );

		} );

	};

	this.loadFiles = function ( files, filesMap, importContext ) {

		if ( files.length > 0 ) {

			filesMap = filesMap || LoaderUtils.createFilesMap( files );

			const manager = new THREE.LoadingManager();
			manager.setURLModifier( function ( url ) {

				url = url.replace( /^(\.?\/)/, '' ); // remove './'

				const file = filesMap[ url ];

				if ( file ) {

					console.log( 'Loading', url );

					return URL.createObjectURL( file );

				}

				return url;

			} );

			manager.addHandler( /\.tga$/i, new TGALoader() );

			for ( let i = 0; i < files.length; i ++ ) {

				scope.loadFile( files[ i ], manager, importContext );

			}

		}

	};

	this.loadFile = function ( file, manager, importContext ) {

		const filename = file.name;
		const extension = filename.split( '.' ).pop().toLowerCase();

		const reader = new FileReader();
		reader.addEventListener( 'progress', function ( event ) {

			const size = '(' + editor.utils.formatNumber( Math.floor( event.total / 1000 ) ) + ' KB)';
			const progress = Math.floor( ( event.loaded / event.total ) * 100 ) + '%';

			console.log( 'Loading', filename, size, progress );

		} );

		switch ( extension ) {

			case 'ifc':

			{

				reader.addEventListener( 'load', async function ( event ) {

					try {

						const contents = event.target.result;
						const object = await loadIfcObject( contents, filename, importContext );
						applyImportContext( object, filename, importContext );
						editor.execute( new AddObjectCommand( editor, object ) );

					} catch ( error ) {

						console.error( error );
						alert( 'Failed to import IFC file.' );

					}

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case '3dm':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { Rhino3dmLoader } = await import( 'three/addons/loaders/3DMLoader.js' );

					const loader = new Rhino3dmLoader();
					loader.setLibraryPath( '../examples/jsm/libs/rhino3dm/' );
					loader.parse( contents, function ( object ) {

						object.name = filename;

						editor.execute( new AddObjectCommand( editor, object ) );

					}, function ( error ) {

						console.error( error );

					} );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case '3ds':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const { TDSLoader } = await import( 'three/addons/loaders/TDSLoader.js' );

					const loader = new TDSLoader();
					const object = loader.parse( event.target.result );

					editor.execute( new AddObjectCommand( editor, object ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case '3mf':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const { ThreeMFLoader } = await import( 'three/addons/loaders/3MFLoader.js' );

					const loader = new ThreeMFLoader();
					const object = loader.parse( event.target.result );

					editor.execute( new AddObjectCommand( editor, object ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'amf':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const { AMFLoader } = await import( 'three/addons/loaders/AMFLoader.js' );

					const loader = new AMFLoader();
					const amfobject = loader.parse( event.target.result );

					editor.execute( new AddObjectCommand( editor, amfobject ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'dae':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { ColladaLoader } = await import( 'three/addons/loaders/ColladaLoader.js' );

					const loader = new ColladaLoader( manager );
					const collada = loader.parse( contents );

					collada.scene.name = filename;

					editor.execute( new AddObjectCommand( editor, collada.scene ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'drc':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { DRACOLoader } = await import( 'three/addons/loaders/DRACOLoader.js' );

					const loader = new DRACOLoader();
					loader.setDecoderPath( '../examples/jsm/libs/draco/' );
					loader.parse( contents, function ( geometry ) {

						let object;

						if ( geometry.index !== null ) {

							const material = new THREE.MeshStandardMaterial();

							object = new THREE.Mesh( geometry, material );
							object.name = filename;

						} else {

							const material = new THREE.PointsMaterial( { size: 0.01 } );
							material.vertexColors = geometry.hasAttribute( 'color' );

							object = new THREE.Points( geometry, material );
							object.name = filename;

						}

						loader.dispose();
						editor.execute( new AddObjectCommand( editor, object ) );

					} );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'fbx':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { FBXLoader } = await import( 'three/addons/loaders/FBXLoader.js' );

					const loader = new FBXLoader( manager );
					const object = loader.parse( contents );

					editor.execute( new AddObjectCommand( editor, object ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'glb':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const loader = await createGLTFLoader();

					loader.parse( contents, '', function ( result ) {

						const scene = result.scene;
						scene.name = filename;

						scene.animations.push( ...result.animations );
						editor.execute( new AddObjectCommand( editor, scene ) );

						loader.dracoLoader.dispose();
						loader.ktx2Loader.dispose();

					} );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'gltf':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const loader = await createGLTFLoader( manager );

					loader.parse( contents, '', function ( result ) {

						const scene = result.scene;
						scene.name = filename;

						scene.animations.push( ...result.animations );
						editor.execute( new AddObjectCommand( editor, scene ) );

						loader.dracoLoader.dispose();
						loader.ktx2Loader.dispose();

					} );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'js':
			case 'json':

			{

				reader.addEventListener( 'load', function ( event ) {

					const contents = event.target.result;

					// 2.0

					if ( contents.indexOf( 'postMessage' ) !== - 1 ) {

						const blob = new Blob( [ contents ], { type: 'text/javascript' } );
						const url = URL.createObjectURL( blob );

						const worker = new Worker( url );

						worker.onmessage = function ( event ) {

							event.data.metadata = { version: 2 };
							handleJSON( event.data );

						};

						worker.postMessage( Date.now() );

						return;

					}

					// >= 3.0

					let data;

					try {

						data = JSON.parse( contents );

					} catch ( error ) {

						alert( error );
						return;

					}

					handleJSON( data );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'kmz':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const { KMZLoader } = await import( 'three/addons/loaders/KMZLoader.js' );

					const loader = new KMZLoader();
					const collada = loader.parse( event.target.result );

					collada.scene.name = filename;

					editor.execute( new AddObjectCommand( editor, collada.scene ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'ldr':
			case 'mpd':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const { LDrawLoader } = await import( 'three/addons/loaders/LDrawLoader.js' );

					const loader = new LDrawLoader();
					loader.setPath( '../../examples/models/ldraw/officialLibrary/' );
					loader.parse( event.target.result, function ( group ) {

						group.name = filename;
						// Convert from LDraw coordinates: rotate 180 degrees around OX
						group.rotation.x = Math.PI;

						editor.execute( new AddObjectCommand( editor, group ) );

					} );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'md2':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { MD2Loader } = await import( 'three/addons/loaders/MD2Loader.js' );

					const geometry = new MD2Loader().parse( contents );
					const material = new THREE.MeshStandardMaterial();

					const mesh = new THREE.Mesh( geometry, material );
					mesh.mixer = new THREE.AnimationMixer( mesh );
					mesh.name = filename;

					mesh.animations.push( ...geometry.animations );
					editor.execute( new AddObjectCommand( editor, mesh ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'obj':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { OBJLoader } = await import( 'three/addons/loaders/OBJLoader.js' );

					const object = new OBJLoader().parse( contents );
					object.name = filename;

					editor.execute( new AddObjectCommand( editor, object ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'pcd':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { PCDLoader } = await import( 'three/addons/loaders/PCDLoader.js' );

					const points = new PCDLoader().parse( contents );
					points.name = filename;

					editor.execute( new AddObjectCommand( editor, points ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'ply':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { PLYLoader } = await import( 'three/addons/loaders/PLYLoader.js' );

					const geometry = new PLYLoader().parse( contents );
					let object;

					if ( geometry.index !== null ) {

						const material = new THREE.MeshStandardMaterial();

						object = new THREE.Mesh( geometry, material );
						object.name = filename;

					} else {

						const material = new THREE.PointsMaterial( { size: 0.01 } );
						material.vertexColors = geometry.hasAttribute( 'color' );

						object = new THREE.Points( geometry, material );
						object.name = filename;

					}

					editor.execute( new AddObjectCommand( editor, object ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'stl':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { STLLoader } = await import( 'three/addons/loaders/STLLoader.js' );

					const geometry = new STLLoader().parse( contents );
					const material = new THREE.MeshStandardMaterial();

					const mesh = new THREE.Mesh( geometry, material );
					mesh.name = filename;

					editor.execute( new AddObjectCommand( editor, mesh ) );

				}, false );

				if ( reader.readAsBinaryString !== undefined ) {

					reader.readAsBinaryString( file );

				} else {

					reader.readAsArrayBuffer( file );

				}

				break;

			}

			case 'svg':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { SVGLoader } = await import( 'three/addons/loaders/SVGLoader.js' );

					const loader = new SVGLoader();
					const paths = loader.parse( contents ).paths;

					//

					const group = new THREE.Group();
					group.name = filename;
					group.scale.multiplyScalar( 0.1 );
					group.scale.y *= - 1;

					for ( let i = 0; i < paths.length; i ++ ) {

						const path = paths[ i ];

						const material = new THREE.MeshBasicMaterial( {
							color: path.color,
							depthWrite: false
						} );

						const shapes = SVGLoader.createShapes( path );

						for ( let j = 0; j < shapes.length; j ++ ) {

							const shape = shapes[ j ];

							const geometry = new THREE.ShapeGeometry( shape );
							const mesh = new THREE.Mesh( geometry, material );

							group.add( mesh );

						}

					}

					editor.execute( new AddObjectCommand( editor, group ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'usda':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { USDLoader } = await import( 'three/addons/loaders/USDLoader.js' );

					const group = new USDLoader().parse( contents );
					group.name = filename;

					editor.execute( new AddObjectCommand( editor, group ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'usdc':
			case 'usdz':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { USDLoader } = await import( 'three/addons/loaders/USDLoader.js' );

					const group = new USDLoader().parse( contents );
					group.name = filename;

					editor.execute( new AddObjectCommand( editor, group ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'vox':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { VOXLoader } = await import( 'three/addons/loaders/VOXLoader.js' );

					const { scene } = new VOXLoader().parse( contents );

					scene.name = filename;

					editor.execute( new AddObjectCommand( editor, scene ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'vtk':
			case 'vtp':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { VTKLoader } = await import( 'three/addons/loaders/VTKLoader.js' );

					const geometry = new VTKLoader().parse( contents );
					const material = new THREE.MeshStandardMaterial();

					const mesh = new THREE.Mesh( geometry, material );
					mesh.name = filename;

					editor.execute( new AddObjectCommand( editor, mesh ) );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			case 'wrl':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { VRMLLoader } = await import( 'three/addons/loaders/VRMLLoader.js' );

					const result = new VRMLLoader().parse( contents );

					editor.execute( new AddObjectCommand( editor, result ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'xyz':

			{

				reader.addEventListener( 'load', async function ( event ) {

					const contents = event.target.result;

					const { XYZLoader } = await import( 'three/addons/loaders/XYZLoader.js' );

					const geometry = new XYZLoader().parse( contents );

					const material = new THREE.PointsMaterial();
					material.vertexColors = geometry.hasAttribute( 'color' );

					const points = new THREE.Points( geometry, material );
					points.name = filename;

					editor.execute( new AddObjectCommand( editor, points ) );

				}, false );
				reader.readAsText( file );

				break;

			}

			case 'zip':

			{

				reader.addEventListener( 'load', function ( event ) {

					handleZIP( event.target.result );

				}, false );
				reader.readAsArrayBuffer( file );

				break;

			}

			default:

				console.error( 'Unsupported file format (' + extension + ').' );

				break;

		}

	};

	function applyImportContext( object, filename, importContext ) {

		if ( !object ) return;
		if ( !object.userData ) object.userData = {};

		if ( filename && !object.name ) object.name = filename;

		if ( importContext?.sceneDocumentId ) {

			object.userData.sceneDocumentId = importContext.sceneDocumentId;

		}

		if ( importContext?.sourceType ) {

			object.userData.sourceType = importContext.sourceType;

		}

		if ( importContext?.sourceType === 'ifc' ) {

			object.userData.ifcModelRoot = true;

		}

	}

	async function getIfcRuntime() {

		if ( ifcRuntimePromise ) return ifcRuntimePromise;

		ifcRuntimePromise = ( async () => {

			const OBC = await import( '@thatopen/components' );
			const components = new OBC.Components();
			components.init();

			const fragments = components.get( OBC.FragmentsManager );
			const workerUrl = new URL( '@thatopen/fragments/dist/Worker/worker.mjs', import.meta.url );
			fragments.init( workerUrl.href );

			const ifcLoader = components.get( OBC.IfcLoader );
			await ifcLoader.setup( {
				autoSetWasm: false,
				wasm: {
					path: 'https://unpkg.com/web-ifc@0.0.74/',
					absolute: true
				}
			} );

			if ( !editor.runtime ) editor.runtime = {};
			editor.runtime.ifc = {
				components,
				fragments,
				ifcLoader,
				models: [],
				indicesByModelId: {},
				indicesByRootUuid: {},
				indicesByObjectUuid: {}
			};

			return { ifcLoader, fragments };

		} )();

		return ifcRuntimePromise;

	}

	function safeAttributeValue( attribute ) {

		if ( attribute && typeof attribute === 'object' && 'value' in attribute ) {

			return attribute.value;

		}

		return attribute;

	}

	function normalizeIfcClassName( value ) {

		if ( typeof value !== 'string' || value.length === 0 ) return 'IFCUNKNOWN';
		return value.toUpperCase();

	}

	function readIfcNodeClassName( node ) {

		if ( !node ) return 'IFCUNKNOWN';
		const raw =
			node.ifcClass ??
			node.type ??
			node.category ??
			safeAttributeValue( node._category ) ??
			'';
		return normalizeIfcClassName( String( raw ) );

	}

	function readIfcNodeLocalId( node ) {

		if ( !node ) return null;
		const candidates = [
			node.localId,
			node.expressID,
			node.expressId,
			safeAttributeValue( node?._localId )
		];

		for ( let i = 0; i < candidates.length; i ++ ) {

			const value = Number( safeAttributeValue( candidates[ i ] ) );
			if ( Number.isFinite( value ) && value > 0 ) return value;

		}

		return null;

	}

	function readLocalIdFromUserData( object ) {

		if ( !object?.userData ) return null;
		const candidates = [ 'localId', 'expressId', 'expressID', 'ifcLocalId', 'ifcExpressId' ];

		for ( let i = 0; i < candidates.length; i ++ ) {

			const key = candidates[ i ];
			const value = Number( object.userData[ key ] );
			if ( Number.isFinite( value ) ) return value;

		}

		return null;

	}

	function assignIfcEntriesToObjects( rootObject, entries, modelId ) {

		const meshObjects = [];
		rootObject.traverse( function ( child ) {

			if ( child.isMesh ) meshObjects.push( child );

		} );

		const byLocalId = {};
		for ( let i = 0; i < entries.length; i ++ ) {

			byLocalId[ entries[ i ].localId ] = entries[ i ];

		}

		const used = new Set();

		for ( let i = 0; i < meshObjects.length; i ++ ) {

			const mesh = meshObjects[ i ];
			const localId = readLocalIdFromUserData( mesh );
			if ( localId === null ) continue;

			const entry = byLocalId[ localId ];
			if ( !entry || used.has( localId ) ) continue;

			entry.objectUuid = mesh.uuid;
			used.add( localId );

		}

		let nextIndex = 0;

		for ( let i = 0; i < meshObjects.length; i ++ ) {

			const mesh = meshObjects[ i ];
			if ( entries.some( ( entry ) => entry.objectUuid === mesh.uuid ) ) continue;

			while ( nextIndex < entries.length && used.has( entries[ nextIndex ].localId ) ) {

				nextIndex ++;

			}

			const entry = entries[ nextIndex ];
			if ( !entry ) break;

			entry.objectUuid = mesh.uuid;
			used.add( entry.localId );
			nextIndex ++;

		}

		for ( let i = 0; i < entries.length; i ++ ) {

			const entry = entries[ i ];
			if ( !entry.objectUuid ) continue;

			const mesh = rootObject.getObjectByProperty( 'uuid', entry.objectUuid );
			if ( !mesh ) continue;

			if ( !mesh.userData ) mesh.userData = {};
			mesh.userData.ifc = {
				modelId,
				rootUuid: rootObject.uuid,
				localId: entry.localId,
				expressId: entry.localId,
				ifcClass: entry.ifcClass
			};

			if ( entry.name && ( !mesh.name || mesh.name === 'Mesh' ) ) {

				mesh.name = entry.name;

			}

		}

	}

	function registerIfcIndex( model, object, entries, importContext ) {

		if ( !editor.runtime ) editor.runtime = {};
		if ( !editor.runtime.ifc ) return;

		const classMap = {};
		const byLocalId = {};
		const byObjectUuid = {};

		for ( let i = 0; i < entries.length; i ++ ) {

			const entry = entries[ i ];
			byLocalId[ entry.localId ] = entry;

			if ( !classMap[ entry.ifcClass ] ) classMap[ entry.ifcClass ] = [];
			classMap[ entry.ifcClass ].push( entry );

			if ( entry.objectUuid ) {

				byObjectUuid[ entry.objectUuid ] = entry;

			}

		}

		const index = {
			modelId: model.modelId,
			rootUuid: object.uuid,
			sceneDocumentId: importContext?.sceneDocumentId || object.userData?.sceneDocumentId || null,
			classMap,
			levelGroups: [],
			entries,
			byLocalId,
			byObjectUuid,
			model
		};

		editor.runtime.ifc.indicesByModelId[ model.modelId ] = index;
		editor.runtime.ifc.indicesByRootUuid[ object.uuid ] = index;

		for ( const objectUuid in byObjectUuid ) {

			editor.runtime.ifc.indicesByObjectUuid[ objectUuid ] = byObjectUuid[ objectUuid ];

		}

	}

	function collectIfcStoreyGroups( spatialTree, entries ) {

		if ( !spatialTree ) return [];
		const entriesByLocalId = {};
		const geometryLocalIdSet = new Set();

		for ( let i = 0; i < entries.length; i ++ ) {

			const entry = entries[ i ];
			entriesByLocalId[ entry.localId ] = entry;
			geometryLocalIdSet.add( entry.localId );

		}

		const groupsByStoreyId = {};

		const visit = ( node, activeStoreyId ) => {

			if ( !node ) return;

			const category = readIfcNodeClassName( node );
			let nextStoreyId = activeStoreyId;

			const resolvedNodeLocalId = readIfcNodeLocalId( node );
			if ( ( category === 'IFCBUILDINGSTOREY' || category === 'IFCBUILDINGSTORY' ) && Number.isFinite( resolvedNodeLocalId ) ) {

				nextStoreyId = resolvedNodeLocalId;
				if ( !groupsByStoreyId[ nextStoreyId ] ) {

					groupsByStoreyId[ nextStoreyId ] = {
						storeyLocalId: nextStoreyId,
						storeyName: `Level ${ nextStoreyId }`,
						localIds: new Set()
					};

				}

			}

			if ( Number.isFinite( resolvedNodeLocalId ) && nextStoreyId !== null && geometryLocalIdSet.has( resolvedNodeLocalId ) ) {

				groupsByStoreyId[ nextStoreyId ]?.localIds.add( resolvedNodeLocalId );

			}

			const children = [];
			if ( Array.isArray( node.children ) ) children.push( ...node.children );
			if ( Array.isArray( node.elements ) ) children.push( ...node.elements );
			for ( let i = 0; i < children.length; i ++ ) {

				visit( children[ i ], nextStoreyId );

			}

		};

		visit( spatialTree, null );

		return Object.values( groupsByStoreyId ).map( ( group ) => {

			const localIds = Array.from( group.localIds );
			const entriesInGroup = localIds.map( ( id ) => entriesByLocalId[ id ] ).filter( Boolean );
			return {
				storeyLocalId: group.storeyLocalId,
				storeyName: group.storeyName,
				localIds,
				entries: entriesInGroup
			};

		} ).filter( ( group ) => group.entries.length > 0 );

	}

	async function resolveIfcStoreyNames( model, levelGroups ) {

		if ( levelGroups.length === 0 ) return levelGroups;

		const storeyIds = levelGroups.map( ( group ) => Number( group.storeyLocalId ) ).filter( ( id ) => Number.isFinite( id ) && id > 0 );
		if ( storeyIds.length === 0 ) return levelGroups;
		const storeyData = await model.getItemsData( storeyIds );
		const nameById = {};

		for ( let i = 0; i < storeyData.length; i ++ ) {

			const item = storeyData[ i ];
			const localId = Number( safeAttributeValue( item?._localId ) );
			const name = safeAttributeValue( item?.Name );
			if ( Number.isFinite( localId ) && typeof name === 'string' && name.trim().length > 0 ) {

				nameById[ localId ] = name.trim();

			}

		}

		return levelGroups.map( ( group ) => ( {
			...group,
			storeyName: nameById[ group.storeyLocalId ] || group.storeyName
		} ) );

	}

	async function buildIfcModelIndex( model, object, importContext ) {

		const localIds = await model.getItemsIdsWithGeometry();
		const itemData = await model.getItemsData( localIds );
		const entries = [];

		for ( let i = 0; i < itemData.length; i ++ ) {

			const item = itemData[ i ] || {};
			const localId = Number( safeAttributeValue( item._localId ) );
			if ( !Number.isFinite( localId ) ) continue;

			const ifcClass = normalizeIfcClassName( safeAttributeValue( item._category ) );
			const itemName = safeAttributeValue( item.Name );

			entries.push( {
				localId,
				expressId: localId,
				ifcClass,
				name: typeof itemName === 'string' && itemName.trim().length > 0 ? itemName.trim() : `${ ifcClass } #${ localId }`
			} );

		}

		assignIfcEntriesToObjects( object, entries, model.modelId );
		registerIfcIndex( model, object, entries, importContext );

		try {

			const spatialTree = await model.getSpatialStructure();
			const rawLevelGroups = collectIfcStoreyGroups( spatialTree, entries );
			const levelGroups = await resolveIfcStoreyNames( model, rawLevelGroups );
			const index = editor.runtime?.ifc?.indicesByModelId?.[ model.modelId ];
			if ( index ) index.levelGroups = levelGroups;

		} catch ( error ) {

			console.warn( 'IFC level grouping failed:', error );

		}

		if ( !object.userData ) object.userData = {};
		object.userData.ifcModelId = model.modelId;

	}

	async function loadIfcObject( contents, filename, importContext ) {

		const runtime = await getIfcRuntime();
		const buffer = new Uint8Array( contents );
		const model = await runtime.ifcLoader.load( buffer, false, filename || 'IFC Model' );
		model.useCamera( editor.viewportCamera || editor.camera );

		if ( editor.runtime?.ifc?.models ) {

			editor.runtime.ifc.models.push( model );

		}

		const object = model.object;
		object.name = filename || object.name || 'IFC Model';

		try {

			await buildIfcModelIndex( model, object, importContext );

		} catch ( error ) {

			console.warn( 'IFC metadata indexing failed:', error );

		}

		return object;

	}

	function handleJSON( data ) {

		if ( data.metadata === undefined ) { // 2.0

			data.metadata = { type: 'Geometry' };

		}

		if ( data.metadata.type === undefined ) { // 3.0

			data.metadata.type = 'Geometry';

		}

		if ( data.metadata.formatVersion !== undefined ) {

			data.metadata.version = data.metadata.formatVersion;

		}

		switch ( data.metadata.type.toLowerCase() ) {

			case 'buffergeometry':

			{

				const loader = new THREE.BufferGeometryLoader();
				const result = loader.parse( data );

				const mesh = new THREE.Mesh( result );

				editor.execute( new AddObjectCommand( editor, mesh ) );

				break;

			}

			case 'geometry':

				console.error( 'Loader: "Geometry" is no longer supported.' );

				break;

			case 'object':

			{

				const loader = new THREE.ObjectLoader();
				loader.setResourcePath( scope.texturePath );

				loader.parse( data, function ( result ) {

					editor.execute( new AddObjectCommand( editor, result ) );

				} );

				break;

			}

			case 'app':

				editor.fromJSON( data );

				break;

		}

	}

	async function handleZIP( contents ) {

		const zip = unzipSync( new Uint8Array( contents ) );

		const manager = new THREE.LoadingManager();
		manager.setURLModifier( function ( url ) {

			const file = zip[ url ];

			if ( file ) {

				console.log( 'Loading', url );

				const blob = new Blob( [ file.buffer ], { type: 'application/octet-stream' } );
				return URL.createObjectURL( blob );

			}

			return url;

		} );

		// Poly

		if ( zip[ 'model.obj' ] && zip[ 'materials.mtl' ] ) {

			const { MTLLoader } = await import( 'three/addons/loaders/MTLLoader.js' );
			const { OBJLoader } = await import( 'three/addons/loaders/OBJLoader.js' );

			const materials = new MTLLoader( manager ).parse( strFromU8( zip[ 'materials.mtl' ] ) );
			const object = new OBJLoader().setMaterials( materials ).parse( strFromU8( zip[ 'model.obj' ] ) );

			editor.execute( new AddObjectCommand( editor, object ) );
			return;

		}

		//

		for ( const path in zip ) {

			const file = zip[ path ];

			const extension = path.split( '.' ).pop().toLowerCase();

			switch ( extension ) {

				case 'fbx':

				{

					const { FBXLoader } = await import( 'three/addons/loaders/FBXLoader.js' );

					const loader = new FBXLoader( manager );
					const object = loader.parse( file.buffer );

					editor.execute( new AddObjectCommand( editor, object ) );

					break;

				}

				case 'glb':

				{

					const loader = await createGLTFLoader();

					loader.parse( file.buffer, '', function ( result ) {

						const scene = result.scene;

						scene.animations.push( ...result.animations );
						editor.execute( new AddObjectCommand( editor, scene ) );

						loader.dracoLoader.dispose();
						loader.ktx2Loader.dispose();

					} );

					break;

				}

				case 'gltf':

				{

					const loader = await createGLTFLoader( manager );

					loader.parse( strFromU8( file ), '', function ( result ) {

						const scene = result.scene;

						scene.animations.push( ...result.animations );
						editor.execute( new AddObjectCommand( editor, scene ) );

						loader.dracoLoader.dispose();
						loader.ktx2Loader.dispose();

					} );

					break;

				}

			}

		}

	}

	async function createGLTFLoader( manager ) {

		const { GLTFLoader } = await import( 'three/addons/loaders/GLTFLoader.js' );
		const { DRACOLoader } = await import( 'three/addons/loaders/DRACOLoader.js' );
		const { KTX2Loader } = await import( 'three/addons/loaders/KTX2Loader.js' );
		const { MeshoptDecoder } = await import( 'three/addons/libs/meshopt_decoder.module.js' );

		const dracoLoader = new DRACOLoader();
		dracoLoader.setDecoderPath( '../examples/jsm/libs/draco/gltf/' );

		const ktx2Loader = new KTX2Loader( manager );
		ktx2Loader.setTranscoderPath( '../examples/jsm/libs/basis/' );

		editor.signals.rendererDetectKTX2Support.dispatch( ktx2Loader );

		const loader = new GLTFLoader( manager );
		loader.setDRACOLoader( dracoLoader );
		loader.setKTX2Loader( ktx2Loader );
		loader.setMeshoptDecoder( MeshoptDecoder );

		return loader;

	}

}

export { Loader };
