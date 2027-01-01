                                                           

                                  
                   
                   
                         
                                 
                        
           
                                                                            
    
 

function interpolate(tpl        , vars                        )         {
  return tpl.replace(/\{([a-z_]+)\}/g, (_, k        ) => (Object.hasOwn(vars, k) ? vars[k] : ""));
}

export function buildDeepLinksWithConfig(
  model             ,
  cfg                 ,
  opts                                                ,
)              {
  const lang = opts?.lang ?? "en";
  const archKey = (model.metadata.architecture || model.hfConfig?.modelType || "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "");

  const defaults = Object.hasOwn(cfg.arch_defaults, archKey)
    ? cfg.arch_defaults[archKey]
    : {
        family: archKey || "transformer",
        slug: archKey || "model",
        mech: "gqa",
        chronicle_entity: archKey || "llm",
      };

  const slug = opts?.slugOverride ?? defaults.slug;
  const vars = {
    base: cfg.base_url,
    ark: cfg.ark_path,
    chronicle: cfg.chronicle_path,
    lang,
    slug,
    family: defaults.family,
    mech: defaults.mech,
    entity: defaults.chronicle_entity,
    layer: "{layer}",
  };

  return {
    slug,
    family: defaults.family,
    workbenchQuants: interpolate(cfg.routes.workbench_quants, vars),
    workbenchBlueprint: interpolate(cfg.routes.workbench_blueprint, vars),
    atlasArch: interpolate(cfg.routes.atlas_arch, vars),
    atlasMech: interpolate(cfg.routes.atlas_mech, vars),
    xrayModel: interpolate(cfg.routes.xray_model, vars),
    chronicleEntity: interpolate(cfg.routes.chronicle_entity, vars),
    layerUrlTemplate: interpolate(cfg.routes.xray_layer, vars),
  };
}


//# sourceURL=deeplinks-core.ts